// Shared, client-safe contracts for the Sales analytics card. Kept separate
// from get-sales-summary.ts (which imports Prisma) so the client component can
// import these types without pulling any server-only module into its bundle.

export const SALES_MODES = ["day", "week", "month", "quarter", "year"] as const;

export type SalesMode = (typeof SALES_MODES)[number];

export function isSalesMode(value: unknown): value is SalesMode {
  return typeof value === "string" && (SALES_MODES as readonly string[]).includes(value);
}

export const SALES_PAYMENT_METHOD_KEYS = ["cash", "bank", "credit"] as const;

export type SalesPaymentMethodKey = (typeof SALES_PAYMENT_METHOD_KEYS)[number];

// Receipts created before payment methods existed have paymentMethod = null.
// They still belong in total sales, so they get their own truthful bucket
// instead of being dropped or guessed into Cash.
export type SalesBreakdownKey = SalesPaymentMethodKey | "unspecified";

export interface SalesBucket {
  amount: string;
  receipts: number;
}

export type SalesTotals = Record<SalesBreakdownKey | "total", SalesBucket>;

export interface SalesReport {
  mode: SalesMode;
  anchorDate: string;
  startDate: string;
  endDate: string;
  today: string;
  isLive: boolean;
  totals: SalesTotals;
}
