import type { Prisma, Supplier, Unit } from "@prisma/client";
import { round2, round3 } from "@/lib/receipts/calculate-totals";
import { normalizeMobile } from "@/lib/suppliers/contact";

export const VALID_UNITS: Unit[] = ["PIECE", "KG", "BOX", "CARTON", "LITER", "DOZEN"];

export const PURCHASE_PAYMENT_METHODS = ["CASH", "BANK", "CREDIT"] as const;
export type PurchasePaymentMethod = (typeof PURCHASE_PAYMENT_METHODS)[number];

export class PurchaseInputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function parsePaymentMethod(value: unknown): PurchasePaymentMethod {
  if (value === "CASH" || value === "BANK" || value === "CREDIT") return value;
  throw new PurchaseInputError("paymentMethod must be CASH, BANK, or CREDIT", 400);
}

export function parsePurchaseDate(value: unknown): Date {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    throw new PurchaseInputError("A valid purchase date is required", 400);
  }
  return date;
}

export function parseSupplierReceiptNumber(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function parsePurchaseNotes(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export interface ParsedPurchaseLine {
  productId: string;
  unit: Unit;
  quantity: number;
  unitPrice: number;
  vatAmount: number;
}

export function parsePurchaseLines(rawLines: unknown): ParsedPurchaseLine[] {
  const lines: Record<string, unknown>[] = Array.isArray(rawLines)
    ? (rawLines as Record<string, unknown>[])
    : [];
  if (lines.length === 0) {
    throw new PurchaseInputError("Add at least one product", 400);
  }

  const parsed: ParsedPurchaseLine[] = [];
  for (const line of lines) {
    const quantity = Number(line.quantity);
    const unitPrice = round3(Number(line.unitPrice));
    const vatAmount = round2(Number(line.vatAmount));
    if (typeof line.productId !== "string" || !Number.isFinite(quantity) || quantity <= 0) {
      throw new PurchaseInputError("Each product must have a positive quantity", 400);
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new PurchaseInputError("Unit price must be zero or more", 400);
    }
    if (!Number.isFinite(vatAmount) || vatAmount < 0) {
      throw new PurchaseInputError("VAT must be zero or more", 400);
    }
    if (typeof line.unit !== "string" || !VALID_UNITS.includes(line.unit as Unit)) {
      throw new PurchaseInputError("Each product must have a valid unit", 400);
    }
    parsed.push({
      productId: line.productId,
      unit: line.unit as Unit,
      quantity,
      unitPrice,
      vatAmount,
    });
  }
  return parsed;
}

export interface ResolvedPurchaseLine extends ParsedPurchaseLine {
  productName: string;
  vatRate: number;
  lineSubtotal: number;
  lineVat: number;
  lineTotal: number;
}

export async function resolvePurchaseLines(
  txn: Prisma.TransactionClient,
  tenantId: string,
  parsedLines: ParsedPurchaseLine[]
): Promise<ResolvedPurchaseLine[]> {
  const resolved: ResolvedPurchaseLine[] = [];
  for (const line of parsedLines) {
    const product = await txn.product.findFirst({
      where: { id: line.productId, tenantId, isActive: true },
    });
    if (!product) {
      throw new PurchaseInputError("One or more products are no longer available", 400);
    }
    // Purchase VAT is entered as a direct SAR amount, not a rate (always
    // manual entry, decoupled from the product's own sales vatRate) --
    // lineVat is the entered amount itself, not a percentage calculation.
    // `vatRate` is still derived and stored on the line for the schema
    // column / any future reporting, but nothing reads it as an input.
    const lineSubtotal = round2(line.unitPrice * line.quantity);
    const lineVat = line.vatAmount;
    const lineTotal = round2(lineSubtotal + lineVat);
    const vatRate = lineSubtotal > 0 ? round2((lineVat / lineSubtotal) * 100) : 0;
    resolved.push({
      ...line,
      productName: product.nameEn,
      vatRate,
      lineSubtotal,
      lineVat,
      lineTotal,
    });
  }
  return resolved;
}

function asTrimmedOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export interface SupplierInput {
  supplierId: string;
  /** True when the caller sent any of the editable supplier detail fields. */
  hasDetails: boolean;
  name?: string;
  vatId?: string | null;
  crNumber?: string | null;
  mobile?: string;
  address?: string | null;
}

/**
 * Reads the optional supplier block from a purchase-receipt payload. Legacy
 * clients only send `supplierId`; the supplier-receipt form sends all detail
 * fields so an unknown supplier can be auto-created (name + mobile mandatory)
 * and an existing one matched on normalized mobile can be refreshed.
 */
export function readSupplierInput(body: Record<string, unknown>): SupplierInput {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const supplierId = typeof body.supplierId === "string" ? body.supplierId.trim() : "";
  const mobileKey = has("supplierMobile")
    ? "supplierMobile"
    : has("supplierPhone")
      ? "supplierPhone"
      : null;
  const hasDetails =
    has("supplierName") ||
    mobileKey !== null ||
    has("supplierVatId") ||
    has("supplierCrNumber") ||
    has("supplierAddress");
  return {
    supplierId,
    hasDetails,
    name: has("supplierName") ? (asTrimmedOrNull(body.supplierName) ?? "") : undefined,
    vatId: has("supplierVatId") ? asTrimmedOrNull(body.supplierVatId) : undefined,
    crNumber: has("supplierCrNumber") ? asTrimmedOrNull(body.supplierCrNumber) : undefined,
    mobile: mobileKey ? (asTrimmedOrNull(body[mobileKey]) ?? "") : undefined,
    address: has("supplierAddress") ? asTrimmedOrNull(body.supplierAddress) : undefined,
  };
}

/**
 * Resolves the supplier for a purchase receipt, all inside the caller's
 * transaction:
 * - `supplierId` only (legacy callers): must exist, otherwise 404.
 * - `supplierId` + detail fields: must exist; name + mobile are mandatory and
 *   the supplier master row is refreshed with the submitted details.
 * - no `supplierId`: name + mobile are mandatory. A supplier with the same
 *   normalized mobile is reused (and refreshed); otherwise a new supplier is
 *   created automatically.
 */
export async function resolveSupplierForReceipt(
  txn: Prisma.TransactionClient,
  tenantId: string,
  input: SupplierInput
): Promise<Supplier> {
  if (input.supplierId) {
    const existing = await txn.supplier.findFirst({
      where: { id: input.supplierId, tenantId },
    });
    if (!existing) {
      throw new PurchaseInputError("Supplier not found", 404);
    }
    if (!input.hasDetails) return existing;

    const name = input.name !== undefined ? input.name : existing.name;
    const mobile = normalizeMobile(input.mobile !== undefined ? input.mobile : existing.phone);
    if (!name) throw new PurchaseInputError("Supplier name is required", 400);
    if (!mobile) throw new PurchaseInputError("Supplier mobile is required", 400);
    return txn.supplier.update({
      where: { id: existing.id },
      data: {
        name,
        phone: mobile,
        ...(input.vatId !== undefined ? { vatId: input.vatId } : {}),
        ...(input.crNumber !== undefined ? { crNumber: input.crNumber } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
      },
    });
  }

  const name = input.name ?? "";
  const mobile = normalizeMobile(input.mobile ?? "");
  if (!name) throw new PurchaseInputError("Supplier name is required", 400);
  if (!mobile) throw new PurchaseInputError("Supplier mobile is required", 400);

  const candidates = await txn.supplier.findMany({
    where: { tenantId, phone: { not: null } },
    orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
  });
  const existing = candidates.find((candidate) => normalizeMobile(candidate.phone) === mobile);
  if (existing) {
    return txn.supplier.update({
      where: { id: existing.id },
      data: {
        name,
        phone: mobile,
        ...(input.vatId !== undefined ? { vatId: input.vatId } : {}),
        ...(input.crNumber !== undefined ? { crNumber: input.crNumber } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
      },
    });
  }

  return txn.supplier.create({
    data: {
      tenantId,
      name,
      phone: mobile,
      vatId: input.vatId ?? null,
      crNumber: input.crNumber ?? null,
      address: input.address ?? null,
    } as Prisma.SupplierUncheckedCreateInput,
  });
}

export async function loadMovementWithRelations(
  txn: Prisma.TransactionClient,
  id: string
) {
  return txn.stockMovement.findUniqueOrThrow({
    where: { id },
    include: {
      product: { select: { nameEn: true, nameAr: true, sku: true } },
      supplier: { select: { name: true } },
      createdByUser: { select: { email: true } },
      purchaseReceipt: { select: { number: true } },
    },
  });
}
