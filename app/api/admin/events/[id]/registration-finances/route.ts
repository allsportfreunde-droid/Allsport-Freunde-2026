import { NextRequest, NextResponse } from "next/server";
import { getEventFinanceSource } from "@/lib/db/event-finance";
import { getEventFinanceOverview } from "@/lib/event-finance";
import { createClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Nicht autorisiert." }, { status: 401, headers });

    const { id } = await params;
    const eventId = Number(id);
    if (!/^\d+$/.test(id) || eventId <= 0 || eventId > 2147483647) {
      return NextResponse.json({ error: "Ungültige Event-ID." }, { status: 400, headers });
    }

    const source = await getEventFinanceSource(eventId);
    if (!source) return NextResponse.json({ error: "Event nicht gefunden." }, { status: 404, headers });
    return NextResponse.json(await getEventFinanceOverview(eventId, source), { headers });
  } catch {
    return NextResponse.json({ error: "Die Finanzübersicht konnte nicht geladen werden." }, { status: 500, headers });
  }
}
