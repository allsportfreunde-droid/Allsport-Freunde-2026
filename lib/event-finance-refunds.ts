import type Stripe from "stripe";
import type { EventFinanceRefundShare } from "@/lib/db/event-finance";

type Refund = Stripe.Refund;

function refundPeople(refund: Refund, registrationId: number): string[] {
  if (refund.metadata?.registration_id !== String(registrationId)) return [];
  return (refund.metadata.person_ids ?? "").split(",").filter(id =>
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
  );
}

export function isActiveRefund(refund: Refund) {
  return refund.status === "succeeded" || refund.status === "pending" || refund.status === "requires_action";
}

export function summarizeOpenRefunds(
  registrationId: number,
  receivedCents: number,
  refunds: Refund[],
  shares: EventFinanceRefundShare[]
) {
  const matches = refunds.map(refund => {
    const people = new Set(refundPeople(refund, registrationId));
    const linkedShares = shares.filter(share => share.refundId === refund.id || people.has(share.personId));
    const linkedCents = linkedShares.reduce((total, share) => total + share.amountCents, 0);
    for (const share of linkedShares) people.add(share.personId);
    return { refund, people, linkedShares, fullyLinked: linkedCents === refund.amount };
  });
  const active = matches.filter(({ refund }) => isActiveRefund(refund));
  const activeCents = active.reduce((total, { refund }) => total + refund.amount, 0);
  const pendingCents = active.reduce((total, { refund }) =>
    total + (refund.status === "succeeded" ? 0 : refund.amount), 0);
  const activePeople = new Set(active.flatMap(match => [...match.people]));
  const succeededPeople = new Set(active.filter(({ refund }) =>
    refund.status === "succeeded").flatMap(match => [...match.people]));
  const historicalUnverified = shares.some(share =>
    share.status === "manual" && !succeededPeople.has(share.personId)
  );

  let incomplete = active.some(match => match.linkedShares.length > 0 && !match.fullyLinked);
  const outstandingShares = shares.filter(share => share.status !== "manual" &&
    !activePeople.has(share.personId));
  let actionCents = 0;
  for (const share of outstandingShares) {
    if (active.some(match => match.people.size === 0 ||
        (!match.fullyLinked && (match.refund.metadata?.person_ids?.length ?? 0) >= 500))) {
      incomplete = true;
    } else {
      // A refund ID accepted by Stripe is sufficient only once its status is known.
      if (share.refundId && !matches.some(({ refund }) => refund.id === share.refundId)) incomplete = true;
      else actionCents += share.amountCents;
    }
  }

  const failed = matches.filter(({ refund, fullyLinked }) => refund.status === "failed" && !fullyLinked);
  for (const match of failed) {
    if (match.people.size > 0 && [...match.people].every(person => activePeople.has(person))) continue;
    const laterPossiblyOverlapping = active.some(other => other.refund.created >= match.refund.created &&
      (other.people.size === 0 || match.people.size === 0 ||
        [...match.people].some(person => other.people.has(person))));
    const competingFailure = failed.some(other => other !== match &&
      (other.people.size === 0 || match.people.size === 0 ||
        [...match.people].some(person => other.people.has(person))));

    if (match.linkedShares.length > 0 || laterPossiblyOverlapping || competingFailure ||
        (match.people.size === 0 && outstandingShares.length > 0)) {
      incomplete = true;
    } else {
      actionCents += match.refund.amount;
    }
  }

  // Old failures may have been retried outside the app. Never show a larger
  // amount due than the captured amount still available for refunds.
  if (actionCents > Math.max(0, receivedCents - activeCents)) {
    return { openCents: pendingCents, incomplete: true, historicalUnverified };
  }
  return { openCents: pendingCents + actionCents, incomplete, historicalUnverified };
}
