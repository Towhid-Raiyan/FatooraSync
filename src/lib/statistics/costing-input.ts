import type { CostCategory } from "@prisma/client";
import { getRiyadhDateKey, isSupportedSalesDateKey, salesDateKeyToUtcDate } from "./sales-period";
import {
  COSTING_CATEGORY_KEYS,
  type CostingCategoryKey,
  type CostingPaymentMethod,
} from "./costing-types";

export class CostingInputError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const CATEGORY_TO_PRISMA: Record<CostingCategoryKey, CostCategory> = {
  rent: "RENT",
  salaries: "SALARIES",
  utilities: "UTILITIES",
  transport: "TRANSPORT",
  supplies: "SUPPLIES",
  maintenance: "MAINTENANCE",
  other: "OTHER",
};

// Decimal(12, 2) allows 10 integer digits; cap well below that so a typo
// can't produce a nonsensical total.
const MAX_COST_AMOUNT = 99_999_999.99;
export const MAX_COST_NOTE_LENGTH = 500;

function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new CostingInputError("Invalid request body", 400);
  }
  return body as Record<string, unknown>;
}

export function parseCostAmount(value: unknown): string {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(num) || num <= 0) {
    throw new CostingInputError("amount must be greater than 0", 400);
  }
  if (num > MAX_COST_AMOUNT) {
    throw new CostingInputError("amount is too large", 400);
  }
  const rounded = Math.round(num * 100) / 100;
  if (Math.abs(rounded - num) > 1e-6) {
    throw new CostingInputError("amount can have at most 2 decimal places", 400);
  }
  return rounded.toFixed(2);
}

export function parseCostDate(value: unknown, todayKey: string = getRiyadhDateKey()): Date {
  if (typeof value !== "string") {
    throw new CostingInputError("date must be a valid YYYY-MM-DD date", 400);
  }
  const key = value.trim();
  if (!isSupportedSalesDateKey(key)) {
    throw new CostingInputError("date must be a valid YYYY-MM-DD date", 400);
  }
  if (key > todayKey) {
    throw new CostingInputError("date cannot be in the future", 400);
  }
  return salesDateKeyToUtcDate(key);
}

export function parseCostCategory(value: unknown): CostCategory {
  if (typeof value !== "string") {
    throw new CostingInputError("category is required", 400);
  }
  const key = value.trim().toLowerCase();
  if (!(COSTING_CATEGORY_KEYS as readonly string[]).includes(key)) {
    throw new CostingInputError("category is invalid", 400);
  }
  return CATEGORY_TO_PRISMA[key as CostingCategoryKey];
}

export function parseCostPaymentMethod(value: unknown): CostingPaymentMethod {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (normalized !== "CASH" && normalized !== "BANK") {
    throw new CostingInputError("paymentMethod must be CASH or BANK", 400);
  }
  return normalized;
}

export function parseCostNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new CostingInputError("note must be text", 400);
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_COST_NOTE_LENGTH) {
    throw new CostingInputError(`note must be ${MAX_COST_NOTE_LENGTH} characters or fewer`, 400);
  }
  return trimmed === "" ? null : trimmed;
}

export interface ParsedCostEntryCreate {
  entryDate: Date;
  amount: string;
  category: CostCategory;
  note: string | null;
  paymentMethod: CostingPaymentMethod;
}

export function parseCostEntryCreate(
  body: unknown,
  todayKey: string = getRiyadhDateKey()
): ParsedCostEntryCreate {
  const raw = asRecord(body);
  return {
    amount: parseCostAmount(raw.amount),
    entryDate: parseCostDate(raw.date, todayKey),
    category: parseCostCategory(raw.category),
    note: parseCostNote(raw.note),
    paymentMethod:
      raw.paymentMethod === undefined ? "CASH" : parseCostPaymentMethod(raw.paymentMethod),
  };
}

export interface ParsedCostEntryPatch {
  entryDate?: Date;
  amount?: string;
  category?: CostCategory;
  note?: string | null;
  paymentMethod?: CostingPaymentMethod;
}

export function parseCostEntryPatch(
  body: unknown,
  todayKey: string = getRiyadhDateKey()
): ParsedCostEntryPatch {
  const raw = asRecord(body);
  const data: ParsedCostEntryPatch = {};

  if (raw.amount !== undefined) data.amount = parseCostAmount(raw.amount);
  if (raw.date !== undefined) data.entryDate = parseCostDate(raw.date, todayKey);
  if (raw.category !== undefined) data.category = parseCostCategory(raw.category);
  if (raw.note !== undefined) data.note = parseCostNote(raw.note);
  if (raw.paymentMethod !== undefined) {
    data.paymentMethod = parseCostPaymentMethod(raw.paymentMethod);
  }

  if (Object.keys(data).length === 0) {
    throw new CostingInputError("No fields to update", 400);
  }
  return data;
}
