import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import type { SupplierCreditPaymentReceiptSnapshot } from "./credit-receipt";
import {
  allocateCreditPayment,
  formatCents,
  formatSupplierCreditPaymentReceiptNumber,
  moneyToCents,
  type CreditReceiptBalance,
} from "./credit";
import {
  getStoredSupplierCreditPaymentReceipt,
  getSupplierCreditPaymentRow,
  getSupplierCreditProfile,
  getSupplierReceiptCreditBalances,
} from "./credit-profile";
import type {
  RecordSupplierCreditPaymentResult,
  SupplierCreditPaymentMethodValue,
} from "./credit-types";

export type SupplierCreditPaymentErrorCode =
  | "SUPPLIER_NOT_FOUND"
  | "NO_OUTSTANDING_CREDIT"
  | "AMOUNT_EXCEEDS_OUTSTANDING"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYMENT_FAILED";

export class SupplierCreditPaymentError extends Error {
  status: number;
  code: SupplierCreditPaymentErrorCode;

  constructor(message: string, status: number, code: SupplierCreditPaymentErrorCode) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface RecordSupplierCreditPaymentInput {
  tenantId: string;
  supplierId: string;
  userId: string;
  amountCents: number;
  method: SupplierCreditPaymentMethodValue;
  note: string | null;
  generateReceipt: boolean;
  idempotencyKey: string;
}

export async function recordSupplierCreditPayment(
  input: RecordSupplierCreditPaymentInput
): Promise<RecordSupplierCreditPaymentResult> {
  const { tenantId, supplierId, userId, amountCents, method, note, generateReceipt, idempotencyKey } = input;
  const amount = formatCents(amountCents);

  const result = await prisma.$transaction(
    async (txn) => {
      // Row-lock the tenant before idempotency lookup or balance reads. Every
      // purchase-receipt save and edit also touches this same Tenant row, so
      // a concurrent CREDIT purchase and supplier payment serialize.
      await txn.tenant.update({
        where: { id: tenantId },
        data: { nextSupplierCreditPaymentNumber: { increment: 0 } },
        select: { id: true },
      });

      const existing = await txn.supplierCreditPayment.findUnique({
        where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } },
        select: {
          id: true,
          supplierId: true,
          amount: true,
          method: true,
          note: true,
          receipt: { select: { id: true } },
        },
      });
      if (existing) {
        const samePayload =
          existing.supplierId === supplierId &&
          moneyToCents(existing.amount) === amountCents &&
          existing.method === method &&
          (existing.note ?? null) === note &&
          Boolean(existing.receipt) === generateReceipt;
        if (!samePayload) {
          throw new SupplierCreditPaymentError(
            "This idempotency key was already used for a different payment",
            409,
            "IDEMPOTENCY_CONFLICT"
          );
        }
        return { paymentId: existing.id, replayed: true } as const;
      }

      const supplier = await txn.supplier.findFirst({
        where: { id: supplierId, tenantId },
        select: {
          id: true,
          name: true,
          vatId: true,
          crNumber: true,
          phone: true,
          address: true,
        },
      });
      if (!supplier) {
        throw new SupplierCreditPaymentError("Supplier not found", 404, "SUPPLIER_NOT_FOUND");
      }

      const creditPurchases = await txn.purchaseReceipt.findMany({
        where: { tenantId, supplierId, paymentMethod: "CREDIT" },
        orderBy: [{ createdAt: "asc" }, { number: "asc" }],
        select: {
          id: true,
          number: true,
          createdAt: true,
          grandTotal: true,
          supplierCreditPaymentAllocations: { select: { amount: true } },
        },
      });
      const receipts: CreditReceiptBalance[] = creditPurchases.map((purchase) => ({
        id: purchase.id,
        number: purchase.number,
        createdAt: purchase.createdAt,
        grandTotalCents: moneyToCents(purchase.grandTotal),
        allocatedCents: purchase.supplierCreditPaymentAllocations.reduce(
          (sum, allocation) => sum + moneyToCents(allocation.amount),
          0
        ),
      }));
      const creditPurchasesCents = receipts.reduce((sum, receipt) => sum + receipt.grandTotalCents, 0);
      const outstandingBeforeCents = receipts.reduce(
        (sum, receipt) => sum + Math.max(0, receipt.grandTotalCents - (receipt.allocatedCents ?? 0)),
        0
      );

      if (outstandingBeforeCents === 0) {
        throw new SupplierCreditPaymentError(
          "This supplier has no outstanding credit",
          400,
          "NO_OUTSTANDING_CREDIT"
        );
      }

      let plan;
      try {
        plan = allocateCreditPayment(receipts, amountCents);
      } catch (err) {
        if (err instanceof RangeError) {
          if (amountCents > outstandingBeforeCents) {
            throw new SupplierCreditPaymentError(
              `Amount exceeds the outstanding credit of ${formatCents(outstandingBeforeCents)} SAR`,
              400,
              "AMOUNT_EXCEEDS_OUTSTANDING"
            );
          }
        }
        throw err;
      }

      const now = new Date();
      const payment = await txn.supplierCreditPayment.create({
        data: {
          tenantId,
          supplierId,
          amount,
          method,
          note,
          idempotencyKey,
          createdByUserId: userId,
          createdAt: now,
          allocations: {
            create: plan.allocations.map((allocation) => ({
              tenantId,
              purchaseReceiptId: allocation.documentId,
              amount: formatCents(allocation.amountCents),
            })),
          },
        },
        select: { id: true },
      });

      if (generateReceipt) {
        const tenant = await txn.tenant.update({
          where: { id: tenantId },
          data: { nextSupplierCreditPaymentNumber: { increment: 1 } },
          select: {
            nextSupplierCreditPaymentNumber: true,
            legalName: true,
            tradeNameEn: true,
            tradeNameAr: true,
            vatNumber: true,
            crNumber: true,
            phone: true,
            address: true,
          },
        });
        const serial = tenant.nextSupplierCreditPaymentNumber - 1;
        const paidBeforeCents = creditPurchasesCents - outstandingBeforeCents;
        const snapshot: SupplierCreditPaymentReceiptSnapshot = {
          version: 1,
          serial,
          receiptNumber: formatSupplierCreditPaymentReceiptNumber(serial),
          issuedAt: now.toISOString(),
          business: {
            legalName: tenant.legalName,
            tradeNameEn: tenant.tradeNameEn,
            tradeNameAr: tenant.tradeNameAr,
            vatNumber: tenant.vatNumber,
            crNumber: tenant.crNumber,
            phone: tenant.phone,
            address: tenant.address,
          },
          supplier: {
            id: supplier.id,
            name: supplier.name,
            vatId: supplier.vatId,
            crNumber: supplier.crNumber,
            phone: supplier.phone,
            address: supplier.address,
          },
          payment: {
            id: payment.id,
            amount,
            method,
            note,
          },
          totals: {
            creditPurchases: formatCents(creditPurchasesCents),
            totalPaid: formatCents(paidBeforeCents + amountCents),
            remainingAfter: formatCents(plan.remainingAfterCents),
          },
          allocations: plan.allocations.map((allocation) => ({
            purchaseReceiptId: allocation.documentId,
            purchaseReceiptNumber: allocation.documentNumber,
            amount: formatCents(allocation.amountCents),
          })),
        };
        await txn.supplierCreditPaymentReceipt.create({
          data: {
            tenantId,
            paymentId: payment.id,
            number: serial,
            snapshot: snapshot as unknown as Prisma.InputJsonValue,
            createdAt: now,
          },
        });
      }

      return { paymentId: payment.id, replayed: false } as const;
    },
    { timeout: 15000, maxWait: 5000 }
  ).catch((err) => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new SupplierCreditPaymentError(
        "This payment was already recorded",
        409,
        "IDEMPOTENCY_CONFLICT"
      );
    }
    throw err;
  });

  const [profile, payment] = await Promise.all([
    getSupplierCreditProfile(tenantId, supplierId),
    getSupplierCreditPaymentRow(tenantId, supplierId, result.paymentId),
  ]);
  if (!profile || !payment) {
    throw new SupplierCreditPaymentError("Supplier not found", 404, "SUPPLIER_NOT_FOUND");
  }
  const purchaseReceiptIds = [
    ...new Set(payment.allocations.map((allocation) => allocation.purchaseReceiptId)),
  ];
  const updatedReceipts = await getSupplierReceiptCreditBalances(tenantId, supplierId, purchaseReceiptIds);

  return {
    payment,
    profile,
    updatedReceipts,
    replayed: result.replayed,
    receiptGenerated: payment.receipt !== null,
  };
}

export { getStoredSupplierCreditPaymentReceipt };
