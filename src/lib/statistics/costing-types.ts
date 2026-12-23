// Shared, client-safe contracts for the Costing section of Statistics.
// Kept separate from get-costing-report.ts / costing-input.ts (which import
// Prisma) so client components can import these types without pulling any
// server-only module into their bundle.

export const COSTING_MODES = ["day", "month", "year"] as const;

export type CostingMode = (typeof COSTING_MODES)[number];

export function isCostingMode(value: unknown): value is CostingMode {
  return typeof value === "string" && (COSTING_MODES as readonly string[]).includes(value);
}

// Order is the order category chips and breakdowns use. Keep in sync with the
// CostCategory Prisma enum (key.toUpperCase()) and the dictionary labels.
export const COSTING_CATEGORY_KEYS = [
  "rent",
  "salaries",
  "utilities",
  "transport",
  "supplies",
  "maintenance",
  "other",
] as const;

export type CostingCategoryKey = (typeof COSTING_CATEGORY_KEYS)[number];

export function isCostingCategoryKey(value: unknown): value is CostingCategoryKey {
  return typeof value === "string" && (COSTING_CATEGORY_KEYS as readonly string[]).includes(value);
}

// Category colours from the approved Costing design: shared by the donut,
// the legend, the entries list and the category chips in the add/edit modal.
export const COSTING_CATEGORY_COLORS: Record<CostingCategoryKey, string> = {
  rent: "#006C35",
  salaries: "#2A8C82",
  utilities: "#D9A441",
  transport: "#D9774B",
  supplies: "#5B7C99",
  maintenance: "#8A6FA8",
  other: "#9AA39D",
};

export const COSTING_PAYMENT_METHODS = ["CASH", "BANK"] as const;

export type CostingPaymentMethod = (typeof COSTING_PAYMENT_METHODS)[number];

export interface CostingEntryDto {
  id: string;
  // Riyadh calendar day, YYYY-MM-DD
  date: string;
  // Two-decimal string, e.g. "145.00"
  amount: string;
  category: CostingCategoryKey;
  note: string | null;
  paymentMethod: CostingPaymentMethod;
}

export interface CostingKpi {
  amount: string;
  count: number;
}

export interface CostingKpis {
  today: CostingKpi;
  month: CostingKpi;
  year: CostingKpi;
}

export interface CostingReport {
  mode: CostingMode;
  anchorDate: string;
  startDate: string;
  endDate: string;
  today: string;
  isLive: boolean;
  entries: CostingEntryDto[];
  kpis: CostingKpis;
}
