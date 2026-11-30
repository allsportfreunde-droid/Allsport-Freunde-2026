import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { GET } from "../app/api/admin/events/[id]/registration-finances/route";
import { getEventFinanceSource, getForeignFinanceRegistrationIds } from "@/lib/db/event-finance";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), getSQL: vi.fn(), getStripe: vi.fn() }));
vi.mock("@/lib/db/utils", () => ({ getSQL: mocks.getSQL }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser } }),
}));
vi.mock("@/lib/stripe", () => ({ getStripe: mocks.getStripe }));

const personId = "038a3bde-dace-4e4d-b075-5402d39d7384";
let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create();
  for (const migration of [
    "0001_base", "0005_finance", "0006_donations", "0010_persons", "0022_refunds", "0029_auto-refunds",
  ]) {
    await db.exec(await readFile(`db/migrations/${migration}.sql`, "utf8"));
  }
  await db.exec(`
    INSERT INTO events (id, title, category, description, date, time, location, price, dress_code, max_participants)
    VALUES (7, 'Event 7', 'fussball', '', '2026-11-28', '10:00', 'Halle', '', '', 50),
           (8, 'Event 8', 'fussball', '', '2026-11-28', '10:00', 'Halle', '', '', 50);
    INSERT INTO registrations (id, event_id, status, is_walk_in, paid_at, stripe_session_id, stripe_payment_intent_id)
    VALUES (21, 7, 'cancelled', false, now(), 'cs_paid', 'pi_paid'),
           (22, 7, 'approved', true, null, null, null),
           (31, 8, 'approved', false, now(), 'cs_other', 'pi_other');
    INSERT INTO checkout_pricing (session_id, registration_id, payment_intent_id) VALUES ('cs_pending', 21, 'pi_pending');
    INSERT INTO registration_persons (id, registration_id, first_name, last_name, refund_announced_at, refund_amount, refund_status)
    VALUES ('${personId}', 21, 'Interner Vorname', 'Interner Name', now(), 2.30, 'processing'),
           (gen_random_uuid(), 31, 'Andere', 'Person', now(), 12.30, 'failed');
    INSERT INTO event_costs (event_id, description, amount) VALUES (7, 'Halle', 12.01), (7, 'Bälle', 0.29), (8, 'Fremd', 99);
    INSERT INTO event_donations (event_id, donor_name, amount) VALUES (7, 'Spende', 999);
  `);
});

afterAll(async () => {
  await db?.close();
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "admin" } } });
  mocks.getStripe.mockReturnValue(null);
  mocks.getSQL.mockReturnValue(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.reduce((text, chunk, i) => text + (i ? `$${i}` : "") + chunk, "");
    return (await db.query(query, values)).rows;
  });
});

function request(id = "7") {
  return GET(new NextRequest(`http://localhost/api/admin/events/${id}/registration-finances`), {
    params: Promise.resolve({ id }),
  });
}

it("liest den Eventbestand aus dem echten SQL-Schema und hält Kosten auf den Cent genau", async () => {
  const source = await getEventFinanceSource(7);
  expect(source).toMatchObject({
    registrations: expect.arrayContaining([
      { registrationId: 21, sessionId: "cs_paid", intentId: "pi_paid", paid: true },
      { registrationId: 22, sessionId: null, intentId: null, paid: false },
    ]),
    checkouts: [{ registrationId: 21, sessionId: "cs_pending", intentId: "pi_pending" }],
    refundShares: [{ registrationId: 21, personId, amountCents: 230, refundId: null, status: "processing" }],
    costs: [{ id: 1, amountCents: 1201, description: "Halle" }, { id: 2, amountCents: 29, description: "Bälle" }],
  });
  expect(source?.registrations).toHaveLength(2);
  expect(await getForeignFinanceRegistrationIds(7, [21, 31, 99])).toEqual(new Set([31]));
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    payments: null, stripeCheckedAt: null, result: null, costs: source?.costs, totalCostCents: 1230,
  });
});

it("prüft den Adminzugang vor Datenbank- und Stripe-Zugriffen", async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  expect((await request()).status).toBe(401);
  expect(mocks.getSQL).not.toHaveBeenCalled();
  expect(mocks.getStripe).not.toHaveBeenCalled();
});

it("liefert für das Event eine reine Aggregation aus SQL und Stripe", async () => {
  const stripe = new Stripe("sk_test_fixture", {
    httpClient: Stripe.createFetchHttpClient(async input => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/checkout/sessions") return Response.json({ data: [
        {
          id: "cs_paid", mode: "payment", client_reference_id: "21",
          metadata: { event_id: "7", registration_id: "21" },
          payment_intent: {
            id: "pi_paid", status: "succeeded", amount: 8500, amount_received: 8500, currency: "eur", created: 900,
            latest_charge: { id: "ch_paid", status: "succeeded", balance_transaction: { id: "txn_paid", fee: 135, currency: "eur" } },
          },
        },
        {
          id: "cs_pending", mode: "payment", client_reference_id: "21",
          metadata: { event_id: "7", registration_id: "21" },
          payment_intent: {
            id: "pi_pending", status: "processing", amount: 4200, amount_received: 0, currency: "eur", created: 1000,
          },
        },
      ], has_more: false });
      if (path === "/v1/refunds") return Response.json({ data: [
        {
          id: "re_local", amount: 230, status: "succeeded", payment_intent: "pi_paid", charge: "ch_paid", currency: "eur",
          metadata: { registration_id: "21", person_ids: personId },
          balance_transaction: { id: "txn_re_local", fee: 0, currency: "eur" },
        },
        {
          id: "re_external", amount: 1250, status: "succeeded", payment_intent: "pi_paid", charge: "ch_paid", currency: "eur",
          balance_transaction: { id: "txn_re_external", fee: 0, currency: "eur" },
        },
        { id: "re_other", amount: 500, status: "pending", payment_intent: "pi_other", charge: "ch_other", currency: "eur" },
      ], has_more: false });
      return Response.json({ error: { type: "invalid_request_error" } }, { status: 400 });
    }),
  });
  mocks.getStripe.mockReturnValue(stripe);
  const response = await request();
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data).toMatchObject({
    payments: { succeededCents: 8500, processingCents: 4200, refundedCents: 1480, openRefundCents: 0, knownFeeCents: 135 },
    totalCostCents: 1230, result: { amountCents: 5655, provisional: false },
  });
  for (const excluded of [personId, "Interner Name", "cs_paid", "pi_other", "re_local", "Spende", "Fremd"]) {
    expect(JSON.stringify(data)).not.toContain(excluded);
  }
});

it("unterscheidet ungültige IDs, nicht vorhandene Events und einen Datenbankausfall", async () => {
  expect((await request("1e2")).status).toBe(400);
  expect((await request("99")).status).toBe(404);
  mocks.getSQL.mockImplementation(() => { throw new Error("Interne Verbindungsdetails"); });
  const response = await request();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Die Finanzübersicht konnte nicht geladen werden." });
  expect(mocks.getStripe).not.toHaveBeenCalled();
});
