import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEventFinanceOverview } from "@/lib/event-finance";
import type { EventFinanceRefundShare, EventFinanceSource } from "@/lib/db/event-finance";

const foreign = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/event-finance", () => ({ getForeignFinanceRegistrationIds: foreign }));

const created = 1760000000;
const registration = { registrationId: 21, paid: true, sessionId: "cs_paid", intentId: "pi_paid" };
const court = { id: 1, description: "Halle", amountCents: 137 };
const source: EventFinanceSource = {
  createdUnix: created, registrations: [registration], checkouts: [], refundShares: [], costs: [court],
};
const personA = "00000000-0000-4000-8000-000000000001";
const personB = "00000000-0000-4000-8000-000000000002";
const fee = (id: string, cents: number, currency = "eur") => ({ id, fee: cents, currency, status: "pending" });
const payment = (id: string, received: number, status = "succeeded", chargeFee: ReturnType<typeof fee> | null = fee(`txn_${id}`, 21)) => ({
  id: `pi_${id}`, amount: 2000, amount_received: received, status, currency: "eur", created,
  latest_charge: { id: `ch_${id}`, status: status === "succeeded" ? "succeeded" : "pending", balance_transaction: chargeFee },
});
const session = (id: string, intent: ReturnType<typeof payment> | string | null, eventId = "7", registrationId = "21") => ({
  id: `cs_${id}`, mode: "payment", client_reference_id: registrationId, payment_intent: intent,
  metadata: { event_id: eventId, registration_id: registrationId },
});
const refund = (id: string, amount: number, status: string, overrides: Record<string, unknown> = {}) => ({
  id: `re_${id}`, payment_intent: "pi_paid", charge: "ch_paid", amount, status, currency: "eur",
  created: created + 10, balance_transaction: status === "succeeded" ? fee(`txn_re_${id}`, 0) : null,
  ...overrides,
});
const share = (personId: string, overrides: Partial<EventFinanceRefundShare> = {}): EventFinanceRefundShare => ({
  registrationId: 21, personId, amountCents: 300, refundId: null, status: "processing", ...overrides,
});

// Exercise stripe-node's real auto-pagination without opening a connection.
function stripeFixture(respond: (url: URL) => unknown) {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const response = respond(new URL(String(input)));
    return response == null
      ? Response.json({ error: { type: "invalid_request_error", message: "Fixture unavailable" } }, { status: 403 })
      : Response.json(response);
  });
  return { stripe: new Stripe("sk_test_fixture", { httpClient: Stripe.createFetchHttpClient(fetch) }), fetch };
}

function page(data: unknown[], has_more = false) {
  return { object: "list", data, has_more };
}

function fixtures(sessions: unknown[] = [session("paid", payment("paid", 1500))], refunds: unknown[] = []) {
  return stripeFixture(url => {
    if (url.pathname === "/v1/checkout/sessions") return page(sessions);
    if (url.pathname === "/v1/refunds") return page(refunds);
    return null;
  });
}

beforeEach(() => {
  foreign.mockReset();
  foreign.mockResolvedValue(new Set());
});

describe("Event-Finanzübersicht", () => {
  it("paginiert Sessions und Refunds, zählt Teilbeträge je Intent einmal und trennt andere Events und Spenden", async () => {
    const { stripe, fetch } = stripeFixture(url => {
      const next = url.searchParams.has("starting_after");
      if (url.pathname === "/v1/checkout/sessions") {
        return next ? page([
          session("async", payment("async", 0, "processing", null)),
          session("duplicate", "pi_paid"),
          session("legacy", payment("legacy", 250), "7", "99"),
          session("second", payment("second", 671)),
          session("requires_action", payment("action", 0, "requires_action", null)),
        ]) : page([
          session("paid", payment("paid", 1500)),
          session("other-event", payment("other", 8000), "8"),
          { ...session("donation", payment("donation", 9000)), metadata: { purpose: "donation" } },
          session("unpaid", null),
        ], true);
      }
      if (url.pathname === "/v1/refunds") {
        return next ? page([
          refund("waiting", 180, "pending"),
          refund("action", 50, "requires_action"),
          refund("foreign", 910, "succeeded", { payment_intent: "pi_other", charge: "ch_other" }),
          refund("partial_b", 120, "succeeded", { payment_intent: null, balance_transaction: fee("txn_re_b", -3) }),
        ]) : page([
          refund("partial_a", 240, "succeeded", { balance_transaction: fee("txn_re_a", 5) }),
        ], true);
      }
      return null;
    });
    const result = await getEventFinanceOverview(7, {
      ...source,
      checkouts: [{ ...registration }, { registrationId: 21, sessionId: "cs_async", intentId: "pi_async" }],
    }, stripe);
    expect(result.payments).toMatchObject({
      succeededCents: 2421, processingCents: 2000, refundedCents: 360,
      openRefundCents: 230, knownFeeCents: 65, feesIncomplete: false,
    });
    expect(result.result).toEqual({ amountCents: 1859, provisional: false });
    expect(result.costs).toEqual([court]);
    expect(foreign).toHaveBeenCalledWith(7, [99]);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("verwirft eine Session mit fremder Anmeldungszuordnung und nutzt gespeicherte Alt-IDs außerhalb der Listen", async () => {
    foreign.mockResolvedValue(new Set([99]));
    const { stripe } = stripeFixture(url => {
      if (url.pathname === "/v1/checkout/sessions") {
        return page([session("foreign", payment("foreign", 8000), "7", "99")]);
      }
      if (url.pathname === "/v1/checkout/sessions/cs_paid") return session("paid", "pi_paid");
      if (url.pathname === "/v1/payment_intents/pi_paid") return payment("paid", 1500);
      if (url.pathname === "/v1/refunds") return page([]);
      return null;
    });
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({ succeededCents: 1500, paymentsIncomplete: true });
    expect(result.result).toBeNull();
  });

  it("verwirft auch eine lokal gespeicherte Referenz bei widersprechender Stripe-Event-ID", async () => {
    const { stripe, fetch } = fixtures([session("paid", payment("paid", 8000), "8")]);
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({ succeededCents: 0, paymentsIncomplete: true });
    expect(result.result).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("behandelt lokal angenommene Erstattungen anhand ihres aktuellen Stripe-Status", async () => {
    const { stripe } = fixtures(undefined, [
      refund("waiting", 300, "pending"),
      refund("failed", 300, "failed", {
        balance_transaction: fee("txn_failed", 5),
        failure_balance_transaction: fee("txn_failed_reversal", -3),
      }),
      refund("canceled", 100, "canceled"),
    ]);
    const result = await getEventFinanceOverview(7, {
      ...source,
      refundShares: [
        share(personA, { refundId: "re_waiting", status: "refunded" }),
        share(personB, { refundId: "re_failed", status: "refunded" }),
      ],
    }, stripe);
    expect(result.payments).toMatchObject({ refundedCents: 0, openRefundCents: 600, knownFeeCents: 23 });
    expect(result.result).toEqual({ amountCents: 1340, provisional: false });
  });

  it("verrechnet einen Stripe-Nachholversuch mit denselben Personen und lässt unbelegte historische Zusagen außen vor", async () => {
    const metadata = { registration_id: "21", person_ids: personA };
    const { stripe } = fixtures(undefined, [
      refund("failed", 300, "failed", { metadata }),
      refund("retry", 300, "succeeded", { metadata, created: created + 60 }),
    ]);
    const result = await getEventFinanceOverview(7, {
      ...source, refundShares: [share(personA, { status: "failed" }), share(personB, { status: "manual" })],
    }, stripe);
    expect(result.payments).toMatchObject({
      refundedCents: 300, openRefundCents: 0, openRefundsIncomplete: false, historicalRefundsUnverified: true,
    });
  });

  it("weist Erstattungen ohne bestimmbaren Nachholbezug als unvollständig aus", async () => {
    const { stripe } = fixtures(undefined, [
      refund("failed", 300, "failed"),
      refund("retry", 300, "succeeded", { created: created + 60 }),
    ]);
    expect((await getEventFinanceOverview(7, source, stripe)).payments).toMatchObject({
      refundedCents: 300, openRefundCents: 0, openRefundsIncomplete: true,
    });
  });

  it("zählt nachweisbar offene lokale Zusagen und externe Stripe-Fehler ohne erneute Erstattung", async () => {
    const { stripe } = fixtures(undefined, [
      refund("external_failed", 200, "failed", { metadata: { registration_id: "21", person_ids: personB } }),
    ]);
    expect((await getEventFinanceOverview(7, { ...source, refundShares: [share(personA)] }, stripe)).payments)
      .toMatchObject({ refundedCents: 0, openRefundCents: 500, openRefundsIncomplete: false });
  });

  it("lässt fehlende Gebühren unbekannt und liefert einen vorläufigen Wert", async () => {
    const { stripe } = fixtures([session("paid", payment("paid", 751, "succeeded", null))]);
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({ knownFeeCents: null, feesIncomplete: true });
    expect(result.result).toEqual({ amountCents: 614, provisional: true });
  });

  it("behält belegte Gebühren bei und ignoriert die Aufhebung eines ungenutzten Autorisierungsbetrags", async () => {
    const { stripe } = fixtures([
      session("paid", payment("paid", 751)),
      session("second", payment("second", 200, "succeeded", null)),
    ], [
      refund("authorization_release", 1249, "succeeded", { reason: "expired_uncaptured_charge" }),
    ]);
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({
      succeededCents: 951, refundedCents: 0, knownFeeCents: 21, feesIncomplete: true,
    });
    expect(result.result).toEqual({ amountCents: 793, provisional: true });
  });

  it("zeigt fehlende Zahlungsnachweise einer lokal bezahlten Anmeldung als unvollständig an", async () => {
    const { stripe } = fixtures([session("paid", null)]);
    const result = await getEventFinanceOverview(7, {
      ...source, registrations: [{ ...registration, intentId: null }],
    }, stripe);
    expect(result.payments).toMatchObject({ succeededCents: 0, paymentsIncomplete: true });
    expect(result.result).toBeNull();
  });

  it("unterdrückt die Ergebnisrechnung für widersprüchliche Zahlungs- und Erstattungsstände", async () => {
    const { stripe } = fixtures(undefined, [refund("inconsistent", 1600, "succeeded")]);
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({
      succeededCents: 1500, refundedCents: 1600, refundsIncomplete: true, openRefundsIncomplete: true,
    });
    expect(result.result).toBeNull();
  });

  it("addiert keine Guthabenbuchung in Fremdwährung zum EUR-Ergebnis", async () => {
    const { stripe } = fixtures([session("paid", payment("paid", 751, "succeeded", fee("txn_usd", 80, "usd")))]);
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({ knownFeeCents: null, feesIncomplete: true, currencyMismatch: true });
    expect(result.result).toEqual({ amountCents: 614, provisional: true });
  });

  it("liefert ohne Stripe weiterhin Kosten und unterscheidet das von vollständig leeren Zahlungsdaten", async () => {
    const unavailable = await getEventFinanceOverview(7, source, null);
    expect(unavailable).toMatchObject({ payments: null, result: null, totalCostCents: 137, stripeCheckedAt: null });
    const empty = await getEventFinanceOverview(7, { ...source, registrations: [] }, fixtures([]).stripe);
    expect(empty.payments).toMatchObject({ succeededCents: 0, processingCents: 0, refundedCents: 0, knownFeeCents: 0 });
    expect(empty.result).toEqual({ amountCents: -137, provisional: false });
  });

  it("zeigt nur erfasste Beträge und unterdrückt das Ergebnis, wenn eine Refund-Folgeseite ausfällt", async () => {
    const { stripe } = stripeFixture(url => {
      if (url.pathname === "/v1/checkout/sessions") return page([session("paid", payment("paid", 1500))]);
      if (url.pathname === "/v1/refunds" && !url.searchParams.has("starting_after")) {
        return page([refund("known", 240, "succeeded"), refund("failed", 300, "failed")], true);
      }
      return null;
    });
    const result = await getEventFinanceOverview(7, source, stripe);
    expect(result.payments).toMatchObject({
      succeededCents: 1500, refundedCents: 240, openRefundCents: 0,
      paymentsIncomplete: false, refundsIncomplete: true, openRefundsIncomplete: true, feesIncomplete: true,
    });
    expect(result.result).toBeNull();
  });
});
