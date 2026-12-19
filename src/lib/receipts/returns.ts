import type { Prisma, RefundMethod } from "@prisma/client";
import { withTenant } from "@/lib/db/tenant-context";
import { PAGE_SIZE } from "./constants";

export interface ReturnListRow {
  id: string;
  number: number;
  createdAt: string;
  grandTotal: string;
  reason: string | null;
  originalReceipt: {
    id: string;
    number: number;
    customerName: string;
    customerVatId: string | null;
  } | null;
  refund: { method: RefundMethod; reference: string | null } | null;
  lines: { productName: string; quantity: string }[];
  issuedByEmail: string | null;
}

export interface CreditNotesListResult {
  returns: ReturnListRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreditNotesListParams {
  page?: number;
  search?: string;
  dateFrom?: Date | null;
  dateTo?: Date | null;
}

export function parseReturnsListParams(params: URLSearchParams): {
  page: number;
  search: string;
  startOfDay: Date | null;
  endOfDay: Date | null;
} {
  const pageParam = Number(params.get("page"));
  const page =
    Number.isFinite(pageParam) && pageParam >= 1 ? Math.min(Math.floor(pageParam), 1_000_000) : 1;
  const search = params.get("search")?.trim() || "";

  const parseDateOrNull = (value: string | null): Date | null => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const startOfDay = parseDateOrNull(params.get("dateFrom"));
  const endOfDay = parseDateOrNull(params.get("dateTo"));
  if (endOfDay) endOfDay.setUTCHours(23, 59, 59, 999);

  return { page, search, startOfDay, endOfDay };
}

// Read-only register of issued credit notes, shared by GET /api/credit-notes
// and the /returns server page. Includes legacy credit notes that predate the
// Refund ledger (refund/reason/issuedByEmail surface as null).
export async function listCreditNotes(
  tenantId: string,
  params: CreditNotesListParams = {}
): Promise<CreditNotesListResult> {
  const pageParam = params.page ?? 1;
  const page =
    Number.isFinite(pageParam) && pageParam >= 1 ? Math.min(Math.floor(pageParam), 1_000_000) : 1;
  const search = params.search?.trim() || "";
  const startOfDay = params.dateFrom ?? null;
  const endOfDay = params.dateTo ?? null;

  const where: Prisma.DocumentWhereInput = { type: "CREDIT_NOTE" };
  if (startOfDay || endOfDay) {
    where.createdAt = {
      ...(startOfDay ? { gte: startOfDay } : {}),
      ...(endOfDay ? { lte: endOfDay } : {}),
    };
  }
  if (search) {
    const strippedHash = search.startsWith("#") ? search.slice(1) : search;
    const parsed = /^\d+$/.test(strippedHash) ? Number(strippedHash) : null;
    const parsedNumber = parsed !== null && parsed <= 2147483647 ? parsed : null;
    where.OR = [
      ...(parsedNumber !== null
        ? [{ number: parsedNumber }, { creditNoteOf: { number: parsedNumber } }]
        : []),
      { customer: { name: { contains: search, mode: "insensitive" } } },
      { customer: { vatId: { contains: search, mode: "insensitive" } } },
    ];
  }

  const [total, documents] = await withTenant(tenantId, (tx) =>
    Promise.all([
      tx.document.count({ where }),
      tx.document.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          number: true,
          createdAt: true,
          grandTotal: true,
          reason: true,
          refund: { select: { method: true, reference: true } },
          creditNoteOf: {
            select: {
              id: true,
              number: true,
              customer: { select: { name: true, vatId: true } },
            },
          },
          lines: { select: { productName: true, quantity: true } },
          createdByUser: { select: { email: true } },
        },
      }),
    ])
  );

  const returns: ReturnListRow[] = documents.map((doc) => ({
    id: doc.id,
    number: doc.number,
    createdAt: doc.createdAt.toISOString(),
    grandTotal: doc.grandTotal.toString(),
    reason: doc.reason,
    originalReceipt: doc.creditNoteOf
      ? {
          id: doc.creditNoteOf.id,
          number: doc.creditNoteOf.number,
          customerName: doc.creditNoteOf.customer.name,
          customerVatId: doc.creditNoteOf.customer.vatId,
        }
      : null,
    refund: doc.refund ? { method: doc.refund.method, reference: doc.refund.reference } : null,
    lines: doc.lines.map((line) => ({
      productName: line.productName,
      quantity: line.quantity.toString(),
    })),
    issuedByEmail: doc.createdByUser?.email ?? null,
  }));

  return { returns, total, page, pageSize: PAGE_SIZE };
}
