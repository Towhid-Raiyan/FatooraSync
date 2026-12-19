import type { RefundMethod, Unit } from "@prisma/client";
import { withTenant } from "@/lib/db/tenant-context";
import { round2, round3 } from "./calculate-totals";

export interface CreditableLine {
  id: string;
  productName: string;
  unit: Unit;
  quantity: number;
  unitPrice: number;
  discount: number;
  vatRate: number;
  originalLineSubtotal: number;
  originalLineVat: number;
  originalLineTotal: number;
  creditedQuantity: number;
  creditedDiscount: number;
  creditedLineSubtotal: number;
  creditedLineVat: number;
  creditedLineTotal: number;
  remainingQuantity: number;
}

export interface PriorReturnLine {
  originalLineId: string;
  productName: string;
  quantity: number;
}

export interface PriorReturn {
  id: string;
  number: number;
  createdAt: string;
  grandTotal: number;
  reason: string | null;
  refund: { method: RefundMethod; reference: string | null } | null;
  lines: PriorReturnLine[];
}

export interface CreditableLinesResult {
  documentId: string;
  documentNumber: number;
  customer: { name: string; vatId: string | null };
  createdAt: string;
  originalGrandTotal: number;
  alreadyCreditedTotal: number;
  remainingRefundable: number;
  hasRemainingCreditableLines: boolean;
  priorReturns: PriorReturn[];
  lines: CreditableLine[];
}

// Remaining-creditable quantity is always computed here, never stored on the
// original line -- DocumentLine rows are immutable once written (see the
// Global Constraints in this plan), so "how much of this line is left to
// credit" is a derived value, summed fresh from whatever credit-note lines
// already point at it via creditedForLineId.
export async function getCreditableLines(tenantId: string, documentId: string): Promise<CreditableLinesResult | null> {
  return withTenant(tenantId, async (tx) => {
    const document = await tx.document.findFirst({
      where: { id: documentId, type: "SALES_RECEIPT" },
      include: {
        customer: { select: { name: true, vatId: true } },
        lines: {
          orderBy: { id: "asc" },
          include: { product: { select: { unit: true } } },
        },
      },
    });
    if (!document) return null;

    const lineIds = document.lines.map((line) => line.id);
    const creditingLines =
      lineIds.length > 0
        ? await tx.documentLine.findMany({
            where: { creditedForLineId: { in: lineIds } },
            select: {
              id: true,
              creditedForLineId: true,
              quantity: true,
              discount: true,
              lineSubtotal: true,
              lineVat: true,
              lineTotal: true,
            },
          })
        : [];

    const creditedByLineId = new Map<
      string,
      { quantity: number; discount: number; lineSubtotal: number; lineVat: number; lineTotal: number }
    >();
    for (const row of creditingLines) {
      const key = row.creditedForLineId as string;
      const current = creditedByLineId.get(key) ?? { quantity: 0, discount: 0, lineSubtotal: 0, lineVat: 0, lineTotal: 0 };
      current.quantity = round3(current.quantity + Number(row.quantity));
      current.discount = round2(current.discount + Number(row.discount));
      current.lineSubtotal = round2(current.lineSubtotal + Number(row.lineSubtotal));
      current.lineVat = round2(current.lineVat + Number(row.lineVat));
      current.lineTotal = round2(current.lineTotal + Number(row.lineTotal));
      creditedByLineId.set(key, current);
    }

    const priorDocs = await tx.document.findMany({
      where: { type: "CREDIT_NOTE", creditNoteOfDocumentId: documentId },
      orderBy: { createdAt: "desc" },
      include: {
        refund: { select: { method: true, reference: true } },
        lines: { orderBy: { id: "asc" } },
      },
    });

    const priorReturns: PriorReturn[] = priorDocs.map((doc) => ({
      id: doc.id,
      number: doc.number,
      createdAt: doc.createdAt.toISOString(),
      grandTotal: Number(doc.grandTotal),
      reason: doc.reason,
      refund: doc.refund ? { method: doc.refund.method, reference: doc.refund.reference } : null,
      lines: doc.lines
        .filter((line) => line.creditedForLineId !== null)
        .map((line) => ({
          originalLineId: line.creditedForLineId as string,
          productName: line.productName,
          quantity: Number(line.quantity),
        })),
    }));

    const lines: CreditableLine[] = document.lines.map((line) => {
      const quantity = Number(line.quantity);
      const credited = creditedByLineId.get(line.id) ?? {
        quantity: 0,
        discount: 0,
        lineSubtotal: 0,
        lineVat: 0,
        lineTotal: 0,
      };
      return {
        id: line.id,
        productName: line.productName,
        unit: line.product.unit,
        quantity,
        unitPrice: Number(line.unitPrice),
        discount: Number(line.discount),
        vatRate: Number(line.vatRate),
        originalLineSubtotal: Number(line.lineSubtotal),
        originalLineVat: Number(line.lineVat),
        originalLineTotal: Number(line.lineTotal),
        creditedQuantity: credited.quantity,
        creditedDiscount: credited.discount,
        creditedLineSubtotal: credited.lineSubtotal,
        creditedLineVat: credited.lineVat,
        creditedLineTotal: credited.lineTotal,
        remainingQuantity: Math.max(0, round3(quantity - credited.quantity)),
      };
    });

    const originalGrandTotal = Number(document.grandTotal);
    const alreadyCreditedTotal = round2(priorReturns.reduce((sum, prior) => sum + prior.grandTotal, 0));

    return {
      documentId: document.id,
      documentNumber: document.number,
      customer: { name: document.customer.name, vatId: document.customer.vatId },
      createdAt: document.createdAt.toISOString(),
      originalGrandTotal,
      alreadyCreditedTotal,
      remainingRefundable: Math.max(0, round2(originalGrandTotal - alreadyCreditedTotal)),
      hasRemainingCreditableLines: lines.some((line) => line.remainingQuantity > 0),
      priorReturns,
      lines,
    };
  });
}

// Receipt history only needs a boolean per row: does this receipt still have
// any returnable quantity? Two bounded queries for the whole page of receipts
// (original lines + sum of already-credited quantities), no N+1.
export async function getReceiptReturnStatuses(
  tenantId: string,
  receiptIds: string[]
): Promise<Map<string, boolean>> {
  const statuses = new Map<string, boolean>();
  if (receiptIds.length === 0) return statuses;

  const lines = await withTenant(tenantId, (tx) =>
    tx.documentLine.findMany({
      where: { documentId: { in: receiptIds } },
      select: { id: true, documentId: true, quantity: true },
    })
  );

  const lineIds = lines.map((line) => line.id);
  const creditedSums =
    lineIds.length > 0
      ? await withTenant(tenantId, (tx) =>
          tx.documentLine.groupBy({
            by: ["creditedForLineId"],
            where: { creditedForLineId: { in: lineIds } },
            _sum: { quantity: true },
          })
        )
      : [];
  const creditedByLineId = new Map(
    creditedSums.map((row) => [row.creditedForLineId as string, Number(row._sum.quantity ?? 0)])
  );

  for (const id of receiptIds) statuses.set(id, false);
  for (const line of lines) {
    const remaining = round3(Number(line.quantity) - (creditedByLineId.get(line.id) ?? 0));
    if (remaining > 0) statuses.set(line.documentId, true);
  }
  return statuses;
}
