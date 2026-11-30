export interface EventFinanceCost {
  id: number;
  description: string;
  amountCents: number;
}

export interface EventFinancePayments {
  succeededCents: number;
  processingCents: number;
  refundedCents: number;
  openRefundCents: number;
  knownFeeCents: number | null;
  paymentsIncomplete: boolean;
  refundsIncomplete: boolean;
  openRefundsIncomplete: boolean;
  feesIncomplete: boolean;
  currencyMismatch: boolean;
  historicalRefundsUnverified: boolean;
}

export interface EventFinanceOverview {
  stripeCheckedAt: string | null;
  payments: EventFinancePayments | null;
  costs: EventFinanceCost[];
  totalCostCents: number;
  result: { amountCents: number; provisional: boolean } | null;
}
