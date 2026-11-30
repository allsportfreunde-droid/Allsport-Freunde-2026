import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { EventFinanceSummary } from "@/components/admin/EventFinancePanel";
import type { EventFinanceOverview } from "@/lib/event-finance-types";

const overview: EventFinanceOverview = {
  stripeCheckedAt: "2026-11-27T08:35:00Z",
  payments: {
    succeededCents: 2501, processingCents: 1050, refundedCents: 750, openRefundCents: 376, knownFeeCents: 55,
    feesIncomplete: false, paymentsIncomplete: false, refundsIncomplete: false,
    openRefundsIncomplete: false, currencyMismatch: false, historicalRefundsUnverified: false,
  },
  costs: [{ id: 1, description: "Halle", amountCents: 500 }, { id: 2, description: "Bälle", amountCents: 103 }],
  totalCostCents: 603,
  result: { amountCents: 1093, provisional: false },
};

it("stellt die getrennten Statussummen und alle Kostenpositionen als EUR-Beträge dar", () => {
  const html = renderToStaticMarkup(<EventFinanceSummary overview={overview} />);
  for (const text of [
    "Eventergebnis", "10,93", "Erfolgreiche Zahlungen", "25,01",
    "Ausstehende Zahlungen", "10,50", "Erfolgte Erstattungen", "7,50",
    "Offene Erstattungen", "3,76", "Stripe-Gebühren", "0,55",
    "Kostenpositionen", "Halle", "Bälle", "Gesamtkosten", "6,03",
  ]) expect(html).toContain(text);
  expect(html).not.toContain("Vorläufig");
  expect(html).not.toContain("Bearbeiten");
});

it("kennzeichnet den vorläufigen Wert und zeigt eine fehlende Gebührenbuchung als unbekannt", () => {
  const html = renderToStaticMarkup(<EventFinanceSummary overview={{
    ...overview,
    payments: { ...overview.payments!, knownFeeCents: null, feesIncomplete: true },
    result: { amountCents: 1148, provisional: true },
  }} />);
  expect(html).toContain("Vorläufig");
  expect(html).toContain("Unbekannt");
  expect(html).toContain("Die Stripe-Gebühren fehlen noch");
  expect(html).toContain("11,48");
});

it("zeigt Teilsummen und Kosten auch bei unvollständigen Erstattungen", () => {
  const html = renderToStaticMarkup(<EventFinanceSummary overview={{
    ...overview,
    payments: { ...overview.payments!, refundsIncomplete: true, openRefundsIncomplete: true },
    result: null,
  }} />);
  expect(html).toContain("Teilsumme");
  expect(html).toContain("Das Eventergebnis bleibt offen");
  expect(html).toContain("eindeutige Zuordnung");
  expect(html).toContain("6,03");
  expect(html).not.toContain("10,93");
});

it("unterscheidet leere Daten von fehlenden Stripe-Daten", () => {
  const empty = renderToStaticMarkup(<EventFinanceSummary overview={{
    ...overview, costs: [], totalCostCents: 0, result: { amountCents: 0, provisional: false },
    payments: {
      ...overview.payments!, succeededCents: 0, processingCents: 0, refundedCents: 0,
      openRefundCents: 0, knownFeeCents: 0,
    },
  }} />);
  const unavailable = renderToStaticMarkup(<EventFinanceSummary overview={{
    ...overview, payments: null, result: null, stripeCheckedAt: null,
  }} />);
  expect(empty).toContain("keine Stripe-Zahlungsvorgänge");
  expect(empty).toContain("keine Kostenpositionen");
  expect(unavailable).toContain("Stripe-Daten sind derzeit nicht verfügbar");
  expect(unavailable).toContain("Halle");
  expect(unavailable).not.toContain(">Erfolgreiche Zahlungen</dt>");
});
