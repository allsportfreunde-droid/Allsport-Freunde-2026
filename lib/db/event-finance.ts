import type { EventFinanceCost } from "@/lib/event-finance-types";
import { getSQL } from "./utils";

interface PaymentReference {
  registrationId: number;
  sessionId: string | null;
  intentId: string | null;
}

export interface EventFinanceRefundShare {
  registrationId: number;
  personId: string;
  amountCents: number;
  refundId: string | null;
  status: "processing" | "failed" | "refunded" | "manual" | null;
}

export interface EventFinanceSource {
  createdUnix: number;
  registrations: (PaymentReference & { paid: boolean })[];
  checkouts: PaymentReference[];
  refundShares: EventFinanceRefundShare[];
  costs: EventFinanceCost[];
}

export async function getEventFinanceSource(eventId: number): Promise<EventFinanceSource | null> {
  const sql = getSQL();
  const rows = await sql`
    WITH event_registrations AS (
      SELECT id, paid_at, stripe_session_id, stripe_payment_intent_id
      FROM registrations WHERE event_id = ${eventId}
    )
    SELECT
      EXTRACT(EPOCH FROM e.created_at)::float8 AS "createdUnix",
      COALESCE((SELECT json_agg(json_build_object(
        'registrationId', r.id, 'sessionId', r.stripe_session_id,
        'intentId', r.stripe_payment_intent_id, 'paid', r.paid_at IS NOT NULL
      )) FROM event_registrations r), '[]'::json) AS registrations,
      COALESCE((SELECT json_agg(json_build_object(
        'registrationId', r.id, 'sessionId', cp.session_id, 'intentId', cp.payment_intent_id
      )) FROM event_registrations r JOIN checkout_pricing cp ON cp.registration_id = r.id
      ), '[]'::json) AS checkouts,
      COALESCE((SELECT json_agg(json_build_object(
        'registrationId', r.id, 'personId', rp.id, 'amountCents', (rp.refund_amount * 100)::bigint,
        'refundId', rp.stripe_refund_id, 'status', rp.refund_status
      )) FROM event_registrations r JOIN registration_persons rp ON rp.registration_id = r.id
      WHERE rp.refund_announced_at IS NOT NULL AND rp.refund_amount > 0
      ), '[]'::json) AS "refundShares",
      COALESCE((SELECT json_agg(json_build_object(
        'id', c.id, 'description', c.description, 'amountCents', (c.amount * 100)::bigint
      ) ORDER BY c.created_at, c.id) FROM event_costs c WHERE c.event_id = e.id
      ), '[]'::json) AS costs
    FROM events e WHERE e.id = ${eventId}
  `;
  return (rows[0] as EventFinanceSource | undefined) ?? null;
}

export async function getForeignFinanceRegistrationIds(eventId: number, registrationIds: number[]) {
  const sql = getSQL();
  const rows = await sql`
    SELECT id FROM registrations WHERE id = ANY(${registrationIds}::int[]) AND event_id <> ${eventId}
  `;
  return new Set(rows.map(row => row.id as number));
}
