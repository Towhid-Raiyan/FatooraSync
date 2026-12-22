import type { Prisma } from "@prisma/client";
import { withTenant } from "@/lib/db/tenant-context";
import { PAGE_SIZE } from "@/lib/receipts/constants";
import type { PurchasePaymentMethodValue } from "./credit-types";

export interface SupplierReceiptListRow {
  id: string;
  number: number;
  supplierReceiptNumber: string | null;
  supplierId: string;
  supplierName: string;
  supplierVatId: string | null;
  purchaseDate: string;
  createdAt: string;
  updatedAt: string;
  paymentMethod: PurchasePaymentMethodValue;
  grandTotal: string;
}

export interface SupplierReceiptListResult {
  receipts: SupplierReceiptListRow[];
  total: number;
  page: number;
  pageSize: number;
}

function parseDateOrNull(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseReceiptsListPage(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(Math.floor(parsed), 1_000_000) : 1;
}

/**
 * Lists all supplier receipts (purchase receipts) for a tenant, newest first,
 * with optional search by supplier name, supplier VAT ID, or receipt number
 * (internal or the supplier's own). Shared by the API route and the server
 * page so the first paint matches a client-side page fetch exactly.
 */
export async function listSupplierReceiptsForTenant(
  tenantId: string,
  options: {
    page?: unknown;
    search?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
  } = {}
): Promise<SupplierReceiptListResult> {
  const page = parseReceiptsListPage(options.page);
  const search = options.search?.trim() || "";
  const startOfDay = parseDateOrNull(options.dateFrom);
  const endOfDay = parseDateOrNull(options.dateTo);
  if (endOfDay) {
    endOfDay.setUTCHours(23, 59, 59, 999);
  }

  // `tenantId` is deliberately absent from this `where` -- withTenant() injects it.
  const where: Prisma.PurchaseReceiptWhereInput = {};
  if (startOfDay || endOfDay) {
    where.purchaseDate = {
      ...(startOfDay ? { gte: startOfDay } : {}),
      ...(endOfDay ? { lte: endOfDay } : {}),
    };
  }
  if (search) {
    const strippedHash = search.startsWith("#") ? search.slice(1) : search;
    const parsed = /^\d+$/.test(strippedHash) ? Number(strippedHash) : null;
    const parsedNumber = parsed !== null && parsed <= 2147483647 ? parsed : null;
    where.OR = [
      ...(parsedNumber !== null ? [{ number: parsedNumber }] : []),
      { supplierReceiptNumber: { contains: search, mode: "insensitive" } },
      { supplier: { name: { contains: search, mode: "insensitive" } } },
      { supplier: { vatId: { contains: search, mode: "insensitive" } } },
    ];
  }

  const [total, purchaseReceipts] = await withTenant(tenantId, (txn) =>
    Promise.all([
      txn.purchaseReceipt.count({ where }),
      txn.purchaseReceipt.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          number: true,
          supplierReceiptNumber: true,
          purchaseDate: true,
          createdAt: true,
          updatedAt: true,
          paymentMethod: true,
          grandTotal: true,
          supplier: { select: { id: true, name: true, vatId: true } },
        },
      }),
    ])
  );

  const receipts: SupplierReceiptListRow[] = purchaseReceipts.map((pr) => ({
    id: pr.id,
    number: pr.number,
    supplierReceiptNumber: pr.supplierReceiptNumber,
    supplierId: pr.supplier.id,
    supplierName: pr.supplier.name,
    supplierVatId: pr.supplier.vatId,
    purchaseDate: pr.purchaseDate.toISOString(),
    createdAt: pr.createdAt.toISOString(),
    updatedAt: pr.updatedAt.toISOString(),
    paymentMethod: pr.paymentMethod as PurchasePaymentMethodValue,
    grandTotal: pr.grandTotal.toString(),
  }));

  return { receipts, total, page, pageSize: PAGE_SIZE };
}
