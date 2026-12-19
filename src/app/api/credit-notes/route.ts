import { NextResponse } from "next/server";
import { Prisma, type RefundMethod } from "@prisma/client";
import { randomUUID } from "crypto";
import { auth } from "@/lib/auth/config";
import { prisma } from "@/lib/db/client";
import {
  calculateDocumentTotals,
  calculateReturnLine,
  round2,
  round3,
} from "@/lib/receipts/calculate-totals";
import { listCreditNotes, parseReturnsListParams } from "@/lib/receipts/returns";
import { computeInvoiceHash, GENESIS_HASH } from "@/lib/zatca/hash-chain";
import { buildZatcaQrPayload } from "@/lib/zatca/qr-payload";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { applyStockMovement } from "@/lib/inventory/apply-stock-movement";

class CreditNoteError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

class ReplayedCreditNote extends Error {
  document: ReplayDocument;
  constructor(document: ReplayDocument) {
    super("Replayed credit note");
    this.document = document;
  }
}

interface RawCreditLine {
  originalLineId?: unknown;
  quantity?: unknown;
  restock?: unknown;
}

interface ParsedCreditLine {
  originalLineId: string;
  quantity: number;
  restock: boolean;
}

type RefundMethodValue = RefundMethod;

interface ReplayDocument {
  id: string;
  number: number;
  grandTotal: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  vatTotal: Prisma.Decimal;
  reason: string | null;
  notes: string | null;
  creditNoteOfDocumentId: string | null;
  tenantId: string;
  type: string;
  idempotencyKey: string | null;
  lines: {
    id: string;
    creditedForLineId: string | null;
    quantity: Prisma.Decimal;
    restock: boolean;
  }[];
  refund: {
    amount: Prisma.Decimal;
    method: RefundMethodValue;
    reference: string | null;
  } | null;
}

const MAX_IDEMPOTENCY_KEY = 100;
const MAX_REASON = 200;
const MAX_REFERENCE = 120;
const MAX_NOTES = 300;

function normalizedNotes(value: unknown): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
}

function sameReturn(
  existing: ReplayDocument,
  originalDocumentId: string,
  parsedLines: ParsedCreditLine[],
  reason: string,
  refund: { method: RefundMethodValue; reference: string | null },
  notes: string | null
): boolean {
  if (existing.type !== "CREDIT_NOTE") return false;
  if (existing.creditNoteOfDocumentId !== originalDocumentId) return false;
  if ((existing.reason ?? "") !== reason) return false;
  if ((existing.notes ?? null) !== notes) return false;
  if (!existing.refund) return false;
  if (existing.refund.method !== refund.method) return false;
  if ((existing.refund.reference ?? null) !== refund.reference) return false;

  if (existing.lines.length !== parsedLines.length) return false;
  const existingSignature = existing.lines
    .map(
      (line) =>
        `${line.creditedForLineId ?? ""}|${round3(Number(line.quantity))}|${line.restock}`
    )
    .sort();
  const requestSignature = parsedLines
    .map((line) => `${line.originalLineId}|${round3(line.quantity)}|${line.restock}`)
    .sort();
  return existingSignature.every((value, index) => value === requestSignature[index]);
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.tenantId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const userId = session.user.id;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const body = await request.json();

  const originalDocumentId =
    typeof body.originalDocumentId === "string" ? body.originalDocumentId : null;
  if (!originalDocumentId) {
    return NextResponse.json({ error: "originalDocumentId is required" }, { status: 400 });
  }

  const idempotencyKey =
    typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY) {
    return NextResponse.json(
      { error: `idempotencyKey is required and must be at most ${MAX_IDEMPOTENCY_KEY} characters` },
      { status: 400 }
    );
  }

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason || reason.length > MAX_REASON) {
    return NextResponse.json(
      { error: `A reason for the return is required and must be at most ${MAX_REASON} characters` },
      { status: 400 }
    );
  }

  const rawNotes = normalizedNotes(body.notes);
  if (rawNotes && rawNotes.length > MAX_NOTES) {
    return NextResponse.json(
      { error: `Notes must be at most ${MAX_NOTES} characters` },
      { status: 400 }
    );
  }
  const notes = rawNotes;

  const rawRefund = body.refund;
  const refundMethod =
    rawRefund && typeof rawRefund === "object" ? (rawRefund as { method?: unknown }).method : null;
  if (refundMethod !== "CASH" && refundMethod !== "BANK_TRANSFER") {
    return NextResponse.json(
      { error: "refund.method must be CASH or BANK_TRANSFER" },
      { status: 400 }
    );
  }
  const rawReference =
    rawRefund && typeof rawRefund === "object"
      ? (rawRefund as { reference?: unknown }).reference
      : undefined;
  if (rawReference !== undefined && rawReference !== null && typeof rawReference !== "string") {
    return NextResponse.json({ error: "refund.reference must be a string" }, { status: 400 });
  }
  const trimmedReference = typeof rawReference === "string" ? rawReference.trim() : "";
  if (trimmedReference.length > MAX_REFERENCE) {
    return NextResponse.json(
      { error: `refund.reference must be at most ${MAX_REFERENCE} characters` },
      { status: 400 }
    );
  }
  const refund = {
    method: refundMethod as RefundMethodValue,
    // Reference is only meaningful for a bank transfer; cash refunds drop it.
    reference: refundMethod === "BANK_TRANSFER" && trimmedReference ? trimmedReference : null,
  };

  const rawLines: RawCreditLine[] = Array.isArray(body.lines) ? body.lines : [];
  if (rawLines.length === 0) {
    return NextResponse.json({ error: "Select at least one item to return" }, { status: 400 });
  }

  const parsedLines: ParsedCreditLine[] = [];
  const seenLineIds = new Set<string>();
  for (const line of rawLines) {
    const quantity = round3(Number(line.quantity));
    if (
      typeof line.originalLineId !== "string" ||
      !line.originalLineId ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      return NextResponse.json(
        { error: "Each returned item must have a positive quantity" },
        { status: 400 }
      );
    }
    if (line.restock !== undefined && typeof line.restock !== "boolean") {
      return NextResponse.json({ error: "restock must be true or false" }, { status: 400 });
    }
    if (seenLineIds.has(line.originalLineId)) {
      return NextResponse.json(
        { error: "The same receipt item cannot appear more than once" },
        { status: 400 }
      );
    }
    seenLineIds.add(line.originalLineId);
    parsedLines.push({
      originalLineId: line.originalLineId,
      quantity,
      restock: line.restock === undefined ? true : line.restock,
    });
  }

  try {
    const created = await prisma.$transaction(
      async (txn) => {
        // Row-locks this tenant and consumes the next credit-note number. Doing
        // this before the idempotency lookup means concurrent retries serialize:
        // the second transaction waits here until the first commits and then
        // sees its row. A replay throws out of the transaction, rolling the
        // number increment back so retries never burn a number or advance the
        // hash chain.
        const tenantCounters = await txn.tenant.update({
          where: { id: tenantId },
          data: { nextCreditNoteNumber: { increment: 1 } },
          select: { nextCreditNoteNumber: true, lastInvoiceHash: true },
        });
        const number = tenantCounters.nextCreditNoteNumber - 1;
        const previousInvoiceHash = tenantCounters.lastInvoiceHash ?? GENESIS_HASH;

        const existing = await txn.document.findFirst({
          where: { tenantId, idempotencyKey },
          include: {
            lines: true,
            refund: { select: { amount: true, method: true, reference: true } },
          },
        });
        if (existing) {
          if (
            sameReturn(
              existing as unknown as ReplayDocument,
              originalDocumentId,
              parsedLines,
              reason,
              refund,
              notes
            )
          ) {
            throw new ReplayedCreditNote(existing as unknown as ReplayDocument);
          }
          throw new CreditNoteError(
            "This idempotencyKey was already used for a different return",
            409
          );
        }

        const original = await txn.document.findFirst({
          where: { id: originalDocumentId, tenantId, type: "SALES_RECEIPT" },
          include: { lines: true },
        });
        if (!original) {
          throw new CreditNoteError("Receipt not found", 404);
        }

        const originalLinesById = new Map(original.lines.map((line) => [line.id, line]));
        for (const line of parsedLines) {
          if (!originalLinesById.has(line.originalLineId)) {
            throw new CreditNoteError("One or more items do not belong to this receipt", 400);
          }
        }

        const originalLineIds = original.lines.map((line) => line.id);
        const creditingLines = await txn.documentLine.findMany({
          where: { tenantId, creditedForLineId: { in: originalLineIds } },
          select: {
            creditedForLineId: true,
            quantity: true,
            discount: true,
            lineSubtotal: true,
            lineVat: true,
            lineTotal: true,
          },
        });
        const creditedByLineId = new Map<
          string,
          {
            quantity: number;
            discount: number;
            lineSubtotal: number;
            lineVat: number;
            lineTotal: number;
          }
        >();
        for (const row of creditingLines) {
          const key = row.creditedForLineId as string;
          const current = creditedByLineId.get(key) ?? {
            quantity: 0,
            discount: 0,
            lineSubtotal: 0,
            lineVat: 0,
            lineTotal: 0,
          };
          current.quantity = round3(current.quantity + Number(row.quantity));
          current.discount = round2(current.discount + Number(row.discount));
          current.lineSubtotal = round2(current.lineSubtotal + Number(row.lineSubtotal));
          current.lineVat = round2(current.lineVat + Number(row.lineVat));
          current.lineTotal = round2(current.lineTotal + Number(row.lineTotal));
          creditedByLineId.set(key, current);
        }

        const resolvedLines: {
          productId: string;
          productName: string;
          quantity: number;
          unitPrice: number;
          discount: number;
          vatRate: number;
          lineSubtotal: number;
          lineVat: number;
          lineTotal: number;
          creditedForLineId: string;
          restock: boolean;
        }[] = [];

        for (const line of parsedLines) {
          const originalLine = originalLinesById.get(line.originalLineId)!;
          const credited = creditedByLineId.get(line.originalLineId) ?? {
            quantity: 0,
            discount: 0,
            lineSubtotal: 0,
            lineVat: 0,
            lineTotal: 0,
          };
          let totals;
          try {
            totals = calculateReturnLine({
              originalQuantity: Number(originalLine.quantity),
              unitPrice: Number(originalLine.unitPrice),
              discount: Number(originalLine.discount),
              vatRate: Number(originalLine.vatRate),
              originalLineSubtotal: Number(originalLine.lineSubtotal),
              originalLineVat: Number(originalLine.lineVat),
              originalLineTotal: Number(originalLine.lineTotal),
              creditedQuantity: credited.quantity,
              creditedDiscount: credited.discount,
              creditedLineSubtotal: credited.lineSubtotal,
              creditedLineVat: credited.lineVat,
              creditedLineTotal: credited.lineTotal,
              quantity: line.quantity,
            });
          } catch (err) {
            if (err instanceof RangeError) {
              throw new CreditNoteError(err.message, 400);
            }
            throw err;
          }

          resolvedLines.push({
            productId: originalLine.productId,
            productName: originalLine.productName,
            quantity: line.quantity,
            unitPrice: Number(originalLine.unitPrice),
            discount: totals.discount,
            vatRate: Number(originalLine.vatRate),
            lineSubtotal: totals.lineSubtotal,
            lineVat: totals.lineVat,
            lineTotal: totals.lineTotal,
            creditedForLineId: originalLine.id,
            restock: line.restock,
          });
        }

        const { subtotal, vatTotal, grandTotal } = calculateDocumentTotals(resolvedLines);

        const priorCredits = await txn.document.aggregate({
          where: {
            tenantId,
            type: "CREDIT_NOTE",
            creditNoteOfDocumentId: original.id,
          },
          _sum: { grandTotal: true },
        });
        const alreadyCredited = Number(priorCredits._sum.grandTotal ?? 0);
        if (round2(alreadyCredited + grandTotal) > round2(Number(original.grandTotal))) {
          throw new CreditNoteError("Refund total exceeds the original receipt total", 400);
        }

        const uuid = randomUUID();
        const createdAt = new Date();
        const invoiceHash = computeInvoiceHash({
          previousInvoiceHash,
          uuid,
          grandTotal: grandTotal.toFixed(2),
          vatTotal: vatTotal.toFixed(2),
          createdAt: createdAt.toISOString(),
        });

        const tenant = await txn.tenant.findUniqueOrThrow({ where: { id: tenantId } });
        const qrCode = buildZatcaQrPayload({
          sellerName: tenant.legalName,
          vatNumber: tenant.vatNumber,
          timestamp: createdAt.toISOString(),
          invoiceTotal: grandTotal.toFixed(2),
          vatTotal: vatTotal.toFixed(2),
        });

        const document = await txn.document.create({
          data: {
            tenantId,
            type: "CREDIT_NOTE",
            number,
            customerId: original.customerId,
            creditNoteOfDocumentId: original.id,
            reason,
            idempotencyKey,
            createdByUserId: userId,
            subtotal,
            vatTotal,
            grandTotal,
            notes,
            uuid,
            invoiceHash,
            previousInvoiceHash,
            qrCode,
            createdAt,
            lines: {
              create: resolvedLines.map((line) => ({
                tenantId,
                productId: line.productId,
                productName: line.productName,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                discount: line.discount,
                vatRate: line.vatRate,
                lineSubtotal: line.lineSubtotal,
                lineVat: line.lineVat,
                lineTotal: line.lineTotal,
                creditedForLineId: line.creditedForLineId,
                restock: line.restock,
              })),
            },
          } as Prisma.DocumentUncheckedCreateInput,
          include: { lines: true },
        });

        const refundRow = await txn.refund.create({
          data: {
            tenantId,
            documentId: document.id,
            amount: grandTotal,
            method: refund.method,
            reference: refund.reference,
            createdByUserId: userId,
          },
          select: { amount: true, method: true, reference: true },
        });

        for (const line of resolvedLines) {
          if (!line.restock) continue;
          await applyStockMovement(txn, {
            tenantId,
            productId: line.productId,
            type: "RETURN",
            quantityDelta: line.quantity,
            createdByUserId: userId,
            documentId: document.id,
          });
        }

        await txn.tenant.update({
          where: { id: tenantId },
          data: { lastInvoiceHash: invoiceHash },
        });

        return { ...document, refund: refundRow };
      },
      { timeout: 15000, maxWait: 5000 }
    );

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    if (err instanceof ReplayedCreditNote) {
      return NextResponse.json(err.document, { status: 200 });
    }
    if (err instanceof CreditNoteError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;

  const url = new URL(request.url);
  const { page, search, startOfDay, endOfDay } = parseReturnsListParams(url.searchParams);
  const result = await listCreditNotes(tenantId, {
    page,
    search,
    dateFrom: startOfDay,
    dateTo: endOfDay,
  });
  return NextResponse.json(result);
}
