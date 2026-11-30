"use client";

import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { EventFinanceOverview } from "@/lib/event-finance-types";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const timestamp = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin",
});

type State =
  | { status: "loading" | "error" }
  | { status: "ready"; overview: EventFinanceOverview };

function formatAmount(cents: number) {
  return euros.format(cents / 100);
}

function AmountRow({ label, cents, partial = false, detail }: {
  label: string;
  cents: number | null;
  partial?: boolean;
  detail?: string;
}) {
  const unknown = cents === null || (partial && cents === 0);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-3">
      <dt className="min-w-0 text-sm font-medium text-gray-800">
        {label}
        {detail && <span className="mt-0.5 block text-xs font-normal text-gray-600">{detail}</span>}
      </dt>
      <dd className="text-right text-sm font-semibold tabular-nums text-gray-900">
        {unknown ? "Unbekannt" : formatAmount(cents)}
        {partial && !unknown && <span className="block text-xs font-normal text-amber-800">Teilsumme</span>}
      </dd>
    </div>
  );
}

export function EventFinanceSummary({ overview }: { overview: EventFinanceOverview }) {
  const { payments, costs, totalCostCents, result } = overview;
  const noPayments = payments && payments.succeededCents === 0 && payments.processingCents === 0 &&
    payments.refundedCents === 0 && payments.openRefundCents === 0 && payments.knownFeeCents === 0 &&
    !payments.paymentsIncomplete && !payments.refundsIncomplete && !payments.openRefundsIncomplete &&
    !payments.feesIncomplete && !payments.historicalRefundsUnverified;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div>
              <h3 className="text-base font-semibold text-gray-900">Eventergebnis</h3>
              <p className="mt-1 text-sm text-gray-600">
                Erfolgreiche Zahlungen abzüglich erfolgter Erstattungen, Stripe-Gebühren und Eventkosten.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">
                {result ? formatAmount(result.amountCents) : "Unbekannt"}
              </p>
              {result?.provisional && (
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                  Vorläufig
                </span>
              )}
            </div>
          </div>
          {result?.provisional && (
            <p className="mt-3 text-sm text-amber-900">
              {payments?.knownFeeCents == null
                ? "Die Stripe-Gebühren fehlen noch. Sie können das Ergebnis verändern."
                : "Für das vorläufige Ergebnis wurden die bisher bekannten Stripe-Gebühren abgezogen."}
            </p>
          )}
        </CardContent>
      </Card>

      {payments?.currencyMismatch && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Stripe meldet auch Beträge in einer anderen Währung. Die Übersicht enthält die belegten EUR-Beträge.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="p-4 sm:p-6">
            <h3 className="mb-2 text-base font-semibold text-gray-900">Stripe-Zahlungen und Erstattungen</h3>
            {payments ? (
              <>
                {noPayments && <p className="text-sm text-gray-600">Für dieses Event liegen keine Stripe-Zahlungsvorgänge vor.</p>}
                {(payments.paymentsIncomplete || payments.refundsIncomplete) && (
                  <p className="text-sm text-amber-900">Stripe-Daten sind teilweise verfügbar. Das Eventergebnis bleibt offen.</p>
                )}
                <dl className="divide-y divide-gray-100">
                  <AmountRow label="Erfolgreiche Zahlungen" cents={payments.succeededCents} partial={payments.paymentsIncomplete} />
                  <AmountRow label="Ausstehende Zahlungen" cents={payments.processingCents} partial={payments.paymentsIncomplete}
                    detail="Bei Stripe in Verarbeitung" />
                  <AmountRow label="Erfolgte Erstattungen" cents={payments.refundedCents} partial={payments.refundsIncomplete} />
                  <AmountRow label="Offene Erstattungen" cents={payments.openRefundCents} partial={payments.openRefundsIncomplete}
                    detail="In Verarbeitung oder mit Handlungsbedarf" />
                  <AmountRow label="Stripe-Gebühren" cents={payments.knownFeeCents} partial={payments.feesIncomplete} />
                </dl>
                {payments.openRefundsIncomplete && (
                  <p className="mt-2 text-sm text-amber-900">Für einige offene Erstattungen fehlen Daten oder eine eindeutige Zuordnung.</p>
                )}
                {payments.historicalRefundsUnverified && (
                  <p className="mt-2 text-sm text-amber-900">Für frühere manuelle Erstattungszusagen fehlt ein eindeutiger Stripe-Beleg.</p>
                )}
              </>
            ) : (
              <p className="text-sm text-gray-700">Stripe-Daten sind derzeit nicht verfügbar. Du kannst den Abruf erneut starten.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-6">
            <h3 className="mb-2 text-base font-semibold text-gray-900">Eventkosten</h3>
            {costs.length ? (
              <table aria-label="Kostenpositionen" className="w-full text-sm">
                <thead className="text-left text-gray-600">
                  <tr>
                    <th scope="col" className="pb-2 pr-3 font-medium">Beschreibung</th>
                    <th scope="col" className="pb-2 text-right font-medium">Betrag</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 border-y border-gray-100">
                  {costs.map(({ id, description, amountCents }) => (
                    <tr key={id} className="[content-visibility:auto]">
                      <td className="py-2 pr-3 wrap-anywhere">{description}</td>
                      <td className="whitespace-nowrap py-2 text-right align-top tabular-nums">{formatAmount(amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" className="pt-3 pr-3 text-left font-semibold">Gesamtkosten</th>
                    <td className="whitespace-nowrap pt-3 text-right font-semibold tabular-nums">{formatAmount(totalCostCents)}</td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              <>
                <p className="text-sm text-gray-600">Für dieses Event sind keine Kostenpositionen eingetragen.</p>
                <dl><AmountRow label="Gesamtkosten" cents={totalCostCents} /></dl>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function EventFinancePanel({ eventId }: { eventId: number }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/events/${eventId}/registration-finances`, {
      cache: "no-store", signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw new Error();
        const overview: EventFinanceOverview = await response.json();
        if (!controller.signal.aborted) setState({ status: "ready", overview });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [eventId, request]);

  const checkedAt = state.status === "ready" ? state.overview.stripeCheckedAt : null;
  const loading = state.status === "loading";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Finanzübersicht</h2>
          {checkedAt && (
            <p className="text-sm text-gray-600">Stripe-Abruf am{" "}
              <time dateTime={checkedAt}>{timestamp.format(new Date(checkedAt))}</time>
            </p>
          )}
        </div>
        <Button type="button" variant="outline" size="sm" className="gap-2" aria-disabled={loading}
          onClick={() => {
            if (loading) return;
            setState({ status: "loading" });
            setRequest(previous => previous + 1);
          }}>
          <RefreshCw aria-hidden="true" className="size-4" />
          {state.status === "error" ? "Erneut versuchen" : "Aktualisieren"}
        </Button>
      </div>
      <p role="status" className="sr-only">
        {loading ? "Finanzdaten werden geladen…" : state.status === "ready" ? "Finanzübersicht abgerufen." : ""}
      </p>
      {loading && (
        <p aria-hidden="true" className="flex items-center gap-2 py-6 text-sm text-gray-700">
          <Loader2 className="size-4 motion-safe:animate-spin" /> Finanzdaten werden geladen…
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          Die Finanzübersicht konnte nicht geladen werden. Versuche es erneut.
        </p>
      )}
      {state.status === "ready" && <EventFinanceSummary overview={state.overview} />}
    </div>
  );
}
