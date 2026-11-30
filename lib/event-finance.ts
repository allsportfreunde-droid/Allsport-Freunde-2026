import type Stripe from "stripe";
import {
  getForeignFinanceRegistrationIds, type EventFinanceSource, type EventFinanceRefundShare,
} from "@/lib/db/event-finance";
import { summarizeOpenRefunds } from "@/lib/event-finance-refunds";
import type { EventFinanceOverview, EventFinancePayments } from "@/lib/event-finance-types";
import { getStripe } from "@/lib/stripe";

const chargeExpansions = ["latest_charge.balance_transaction", "latest_charge.failure_balance_transaction"];
const sessionExpansions = chargeExpansions.map(field => `payment_intent.${field}`);
const timeZoneBufferSeconds = 86400;
const fallbackConcurrency = 5;

type Intent = Stripe.PaymentIntent;
type Session = Stripe.Checkout.Session;

function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function registrationIdFromReference(value: string | null | undefined) {
  return value && /^[1-9]\d*$/.test(value) && Number(value) <= 2147483647 ? Number(value) : null;
}

async function inBatches<T>(items: T[], read: (item: T) => Promise<void>) {
  for (let index = 0; index < items.length; index += fallbackConcurrency) {
    await Promise.all(items.slice(index, index + fallbackConcurrency).map(read));
  }
}

async function loadEventIntents(stripe: Stripe, eventId: number, source: EventFinanceSource) {
  const references = [...source.registrations, ...source.checkouts];
  const registrations = new Set(source.registrations.map(row => row.registrationId));
  const sessionOwners = new Map<string, number>();
  const conflictingSessions = new Set<string>();
  let incomplete = false;
  for (const { registrationId, sessionId } of references) {
    if (!sessionId) continue;
    const previous = sessionOwners.get(sessionId);
    if (previous !== undefined && previous !== registrationId) {
      conflictingSessions.add(sessionId);
      incomplete = true;
    }
    sessionOwners.set(sessionId, registrationId);
  }

  const sessions = new Map<string, Session>();
  let historyRead = false;
  try {
    for await (const session of stripe.checkout.sessions.list({
      created: { gte: Math.max(0, Math.floor(source.createdUnix) - timeZoneBufferSeconds) },
      limit: 100,
      expand: sessionExpansions.map(field => `data.${field}`),
    })) {
      if (sessionOwners.has(session.id) || session.metadata?.event_id === String(eventId) ||
          (!session.metadata?.event_id &&
            registrations.has(registrationIdFromReference(session.metadata?.registration_id) ?? 0))) {
        sessions.set(session.id, session);
      }
    }
    historyRead = true;
  } catch {
    incomplete = true;
  }

  await inBatches([...sessionOwners.keys()].filter(id => !sessions.has(id)), async id => {
    try {
      sessions.set(id, await stripe.checkout.sessions.retrieve(id, { expand: sessionExpansions }));
    } catch {
      incomplete = true;
    }
  });

  const intents = new Map<string, { registrationId: number; intent: Intent | null }>();
  const intentBySession = new Map<string, string>();
  const excludedIntents = new Set<string>();
  function attachIntent(id: string, registrationId: number, intent: Intent | null) {
    const previous = intents.get(id);
    if (previous && previous.registrationId !== registrationId) {
      excludedIntents.add(id);
      incomplete = true;
    }
    intents.set(id, { registrationId, intent: intent ?? previous?.intent ?? null });
  }

  // An explicit event reference can recover a deleted registration. Check for
  // surviving registrations of other events before trusting that reference.
  const unknown = new Set<number>();
  for (const session of sessions.values()) {
    const registrationId = registrationIdFromReference(session.metadata?.registration_id);
    if (session.metadata?.event_id === String(eventId) && registrationId && !registrations.has(registrationId)) {
      unknown.add(registrationId);
    }
  }
  const foreign = unknown.size ? await getForeignFinanceRegistrationIds(eventId, [...unknown]) : new Set<number>();

  for (const session of sessions.values()) {
    const knownOwner = sessionOwners.get(session.id);
    const metadata = session.metadata?.registration_id;
    const reference = session.client_reference_id;
    const event = session.metadata?.event_id;
    const registrationId = knownOwner ?? registrationIdFromReference(metadata);
    const intentId = stripeId(session.payment_intent);
    const belongs = registrationId != null &&
      !conflictingSessions.has(session.id) && !foreign.has(registrationId) &&
      session.mode === "payment" &&
      (metadata == null || metadata === String(registrationId)) &&
      (reference == null || reference === String(registrationId)) &&
      (event == null || event === String(eventId)) &&
      (knownOwner !== undefined || registrations.has(registrationId) ||
        (event === String(eventId) && reference === metadata));
    if (!belongs) {
      conflictingSessions.add(session.id);
      if (intentId) excludedIntents.add(intentId);
      if (knownOwner !== undefined || event === String(eventId)) incomplete = true;
      continue;
    }
    if (intentId) {
      intentBySession.set(session.id, intentId);
      attachIntent(intentId, registrationId, typeof session.payment_intent === "object" ? session.payment_intent : null);
    } else if (session.payment_status === "paid") {
      incomplete = true;
    }
  }

  for (const { registrationId, sessionId, intentId } of references) {
    if (!intentId) continue;
    const sessionIntent = sessionId ? intentBySession.get(sessionId) : undefined;
    if (sessionId && (conflictingSessions.has(sessionId) || (sessionIntent && sessionIntent !== intentId))) {
      excludedIntents.add(intentId);
      incomplete = true;
    }
    attachIntent(intentId, registrationId, null);
  }

  for (const id of excludedIntents) intents.delete(id);
  await inBatches([...intents].filter(([, row]) => !row.intent), async ([id, row]) => {
    try {
      row.intent = await stripe.paymentIntents.retrieve(id, { expand: chargeExpansions });
    } catch {
      incomplete = true;
    }
  });
  for (const { registrationId, sessionId, intentId, paid } of source.registrations) {
    if (!paid) continue;
    const payment = intents.get(intentId ?? intentBySession.get(sessionId ?? "") ?? "");
    if (!payment?.intent || payment.registrationId !== registrationId) incomplete = true;
  }
  return { intents, intentBySession, incomplete, historyRead };
}

interface CapturedPayment {
  registrationId: number;
  receivedCents: number;
  chargeId: string | null;
  created: number;
  refunds: Stripe.Refund[];
}

export async function getEventFinanceOverview(
  eventId: number,
  source: EventFinanceSource,
  stripe = getStripe({ timeout: 8000, maxNetworkRetries: 1 })
): Promise<EventFinanceOverview> {
  const overview: EventFinanceOverview = {
    costs: source.costs,
    totalCostCents: source.costs.reduce((sum, cost) => sum + cost.amountCents, 0),
    stripeCheckedAt: null,
    payments: null,
    result: null,
  };
  if (!stripe) return overview;

  const { intents, intentBySession, incomplete, historyRead } = await loadEventIntents(stripe, eventId, source);
  if (!historyRead && ![...intents.values()].some(row => row.intent)) return overview;

  const payments: EventFinancePayments = {
    succeededCents: 0, processingCents: 0, refundedCents: 0, openRefundCents: 0, knownFeeCents: null,
    paymentsIncomplete: incomplete, refundsIncomplete: incomplete, openRefundsIncomplete: incomplete,
    feesIncomplete: incomplete, currencyMismatch: false, historicalRefundsUnverified: false,
  };
  const feeTransactions = new Set<string>();
  function accumulateFee(transaction: string | Stripe.BalanceTransaction | null | undefined, required: boolean) {
    if (!transaction && !required) return;
    if (!transaction || typeof transaction === "string" || transaction.currency !== "eur") {
      payments.feesIncomplete = true;
      if (transaction && typeof transaction === "object") payments.currencyMismatch = true;
      return;
    }
    if (feeTransactions.has(transaction.id)) return;
    feeTransactions.add(transaction.id);
    payments.knownFeeCents = (payments.knownFeeCents ?? 0) + transaction.fee;
  }

  const captured = new Map<string, CapturedPayment>();
  const chargeToIntent = new Map<string, string>();
  for (const [intentId, { registrationId, intent }] of intents) {
    if (!intent) continue;
    const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
    const receivedCents = intent.status === "succeeded" || charge?.status === "succeeded" ?
      intent.amount_received : 0;
    const processingCents = intent.status === "processing" ? Math.max(0, intent.amount - receivedCents) : 0;
    accumulateFee(charge?.balance_transaction, receivedCents > 0);
    accumulateFee(charge?.failure_balance_transaction, false);
    if (!receivedCents && !processingCents) continue;
    if (intent.currency !== "eur") {
      payments.currencyMismatch = payments.paymentsIncomplete = payments.openRefundsIncomplete = true;
      if (receivedCents) payments.refundsIncomplete = payments.feesIncomplete = true;
      continue;
    }
    payments.processingCents += processingCents;
    if (!receivedCents) continue;

    payments.succeededCents += receivedCents;
    const chargeId = stripeId(intent.latest_charge);
    if (chargeId) chargeToIntent.set(chargeId, intentId);
    captured.set(intentId, { registrationId, receivedCents, chargeId, created: intent.created, refunds: [] });
  }

  if (captured.size) {
    const created = [...captured.values()].reduce((oldest, payment) => Math.min(oldest, payment.created), Infinity);
    const refundIds = new Set<string>();
    try {
      for await (const refund of stripe.refunds.list({
        created: { gte: created },
        limit: 100,
        expand: ["data.balance_transaction", "data.failure_balance_transaction"],
      })) {
        const chargeId = stripeId(refund.charge);
        const paymentIntent = stripeId(refund.payment_intent);
        const intentFromCharge = chargeToIntent.get(chargeId ?? "");
        const intentId = intentFromCharge ?? paymentIntent ?? "";
        const payment = captured.get(intentId);
        if (!payment || refundIds.has(refund.id) || refund.reason === "expired_uncaptured_charge") continue;
        if ((intentFromCharge && paymentIntent && intentFromCharge !== paymentIntent) ||
            (payment.chargeId && chargeId && payment.chargeId !== chargeId) || refund.currency !== "eur" ||
            (refund.status !== "succeeded" && refund.status !== "pending" && refund.status !== "requires_action" &&
              refund.status !== "failed" && refund.status !== "canceled")) {
          if (refund.currency !== "eur") payments.currencyMismatch = true;
          payments.refundsIncomplete = payments.openRefundsIncomplete = payments.feesIncomplete = true;
          continue;
        }
        refundIds.add(refund.id);
        payment.refunds.push(refund);
        if (refund.status === "succeeded") payments.refundedCents += refund.amount;
        accumulateFee(refund.balance_transaction, refund.status === "succeeded");
        accumulateFee(refund.failure_balance_transaction, false);
      }
    } catch {
      payments.refundsIncomplete = payments.openRefundsIncomplete = payments.feesIncomplete = true;
    }
  }

  for (const payment of captured.values()) {
    const refunded = payment.refunds.reduce((sum, refund) =>
      sum + (refund.status === "succeeded" ? refund.amount : 0), 0);
    if (refunded > payment.receivedCents) {
      // Stripe reads of the payment and its refunds are not an atomic snapshot.
      payments.refundsIncomplete = payments.openRefundsIncomplete = true;
    }
  }

  const paidRegistrations = new Map(source.registrations.map(row => [row.registrationId, row]));
  const sharesByIntent = new Map<string, EventFinanceRefundShare[]>();
  for (const share of source.refundShares) {
    const registration = paidRegistrations.get(share.registrationId);
    const intentId = registration?.intentId ?? intentBySession.get(registration?.sessionId ?? "") ?? "";
    if (captured.get(intentId)?.registrationId !== share.registrationId) {
      if (share.status === "manual") payments.historicalRefundsUnverified = true;
      else payments.openRefundsIncomplete = true;
      continue;
    }
    const shares = sharesByIntent.get(intentId) ?? [];
    shares.push(share);
    sharesByIntent.set(intentId, shares);
  }

  for (const [id, payment] of captured) {
    // A partial Stripe page may omit a later replacement of a failed refund.
    const shares = payments.refundsIncomplete ? [] : sharesByIntent.get(id) ?? [];
    const refunds = payments.refundsIncomplete ? payment.refunds.filter(refund => refund.status !== "failed") : payment.refunds;
    const open = summarizeOpenRefunds(payment.registrationId, payment.receivedCents, refunds, shares);
    payments.openRefundCents += open.openCents;
    payments.openRefundsIncomplete ||= open.incomplete;
    payments.historicalRefundsUnverified ||= open.historicalUnverified;
  }

  if (!payments.feesIncomplete) payments.knownFeeCents ??= 0;
  overview.payments = payments;
  overview.stripeCheckedAt = new Date().toISOString();
  if (!payments.paymentsIncomplete && !payments.refundsIncomplete) {
    overview.result = {
      amountCents: payments.succeededCents - payments.refundedCents -
        (payments.knownFeeCents ?? 0) - overview.totalCostCents,
      provisional: payments.feesIncomplete,
    };
  }
  return overview;
}
