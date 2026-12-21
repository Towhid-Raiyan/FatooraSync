import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import type { CreditPaymentReceiptSnapshot } from "./credit-receipt";
import {
  allocateCreditPayment,
  formatCents,
  formatCreditPaymentReceiptNumber,
  moneyToCents,
  type CreditReceiptBalance,
} from "./credit";
import {
  getCreditPaymentRow,
  getCreditProfile,
  getReceiptCreditBalances,
} from "./credit-profile";
import type {
  CreditPaymentMethodValue,
  RecordCreditPaymentResult,
} from "./credit-types";

export type CreditPaymentErrorCode =
  | "CUSTOMER_NOT_FOUND"
  | "WALK_IN_NOT_ALLOWED"
  | "NO_OUTSTANDING_CREDIT"
  | "AMOUNT_EXCEEDS_OUTSTANDING"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYMENT_FAILED";

export class CreditPaymentError extends Error {
  status: number;
  code: CreditPaymentErrorCode;

  constructor(message: string, status: number, code: CreditPaymentErrorCode) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface RecordCreditPaymentInput {
  tenantId: string;
  customerId: string;
  userId: string;
  amountCents: number;
  method: CreditPaymentMethodValue;
  note: string | null;
  generateReceipt: boolean;
  idempotencyKey: string;
}

export async function recordCreditPayment(
  input: RecordCreditPaymentInput
): Promise<RecordCreditPaymentResult> {
  const { tenantId, customerId, userId, amountCents, method, note, generateReceipt, idempotencyKey } = input;
  const amount = formatCents(amountCents);

  const result = await prisma.$transaction(
    async (txn) => {
      // Row-lock the tenant before idempotency lookup or balance reads. Every
      // receipt save also updates this same Tenant row, so a concurrent CREDIT
      // sale and a credit payment serialize: neither can allocate against a
      // stale outstanding balance. `increment: 0` is a real UPDATE/lock without
      // consuming a receipt serial.
      await txn.tenant.update({
        where: { id: tenantId },
        data: { nextCreditPaymentNumber: { increment: 0 } },
        select: { id: true },
      });

      const existing = await txn.creditPayment.findUnique({
        where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } },
        select: {
          id: true,
          customerId: true,
          amount: true,
          method: true,
          note: true,
          receipt: { select: { id: true } },
        },
      });
      if (existing) {
        const samePayload =
          existing.customerId === customerId &&
          moneyToCents(existing.amount) === amountCents &&
          existing.method === method &&
          (existing.note ?? null) === note &&
          Boolean(existing.receipt) === generateReceipt;
        if (!samePayload) {
          throw new CreditPaymentError(
            "This idempotency key was already used for a different payment",
            409,
            "IDEMPOTENCY_CONFLICT"
          );
        }
        return { paymentId: existing.id, replayed: true } as const;
      }

      const customer = await txn.customer.findFirst({
        where: { id: customerId, tenantId },
        select: {
          id: true,
          name: true,
          vatId: true,
          crNumber: true,
          phone: true,
          address: true,
          isWalkIn: true,
        },
      });
      if (!customer) {
        throw new CreditPaymentError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
      }
      if (customer.isWalkIn) {
        throw new CreditPaymentError(
          "The Walk-in Customer cannot hold a credit balance",
          400,
          "WALK_IN_NOT_ALLOWED"
        );
      }

      const creditDocs = await txn.document.findMany({
        where: { tenantId, customerId, type: "SALES_RECEIPT", paymentMethod: "CREDIT" },
        orderBy: [{ createdAt: "asc" }, { number: "asc" }],
        select: {
          id: true,
          number: true,
          createdAt: true,
          grandTotal: true,
          creditPaymentAllocations: { select: { amount: true } },
        },
      });
      const receipts: CreditReceiptBalance[] = creditDocs.map((doc) => ({
        id: doc.id,
        number: doc.number,
        createdAt: doc.createdAt,
        grandTotalCents: moneyToCents(doc.grandTotal),
        allocatedCents: doc.creditPaymentAllocations.reduce((sum, a) => sum + moneyToCents(a.amount), 0),
      }));
      const creditSalesCents = receipts.reduce((sum, receipt) => sum + receipt.grandTotalCents, 0);
      const outstandingBeforeCents = receipts.reduce(
        (sum, receipt) => sum + Math.max(0, receipt.grandTotalCents - (receipt.allocatedCents ?? 0)),
        0
      );

      if (outstandingBeforeCents === 0) {
        throw new CreditPaymentError(
          "This customer has no outstanding credit",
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
            throw new CreditPaymentError(
              `Amount exceeds the outstanding credit of ${formatCents(outstandingBeforeCents)} SAR`,
              400,
              "AMOUNT_EXCEEDS_OUTSTANDING"
            );
          }
        }
        throw err;
      }

      const now = new Date();
      const payment = await txn.creditPayment.create({
        data: {
          tenantId,
          customerId,
          amount,
          method,
          note,
          idempotencyKey,
          createdByUserId: userId,
          createdAt: now,
          allocations: {
            create: plan.allocations.map((allocation) => ({
              tenantId,
              documentId: allocation.documentId,
              amount: formatCents(allocation.amountCents),
            })),
          },
        },
        select: { id: true },
      });

      if (generateReceipt) {
        const tenant = await txn.tenant.update({
          where: { id: tenantId },
          data: { nextCreditPaymentNumber: { increment: 1 } },
          select: {
            nextCreditPaymentNumber: true,
            legalName: true,
            tradeNameEn: true,
            tradeNameAr: true,
            vatNumber: true,
            crNumber: true,
            phone: true,
            address: true,
          },
        });
        const serial = tenant.nextCreditPaymentNumber - 1;
        const paidBeforeCents = creditSalesCents - outstandingBeforeCents;
        const snapshot: CreditPaymentReceiptSnapshot = {
          version: 1,
          serial,
          receiptNumber: formatCreditPaymentReceiptNumber(serial),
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
          customer: {
            id: customer.id,
            name: customer.name,
            vatId: customer.vatId,
            crNumber: customer.crNumber,
            phone: customer.phone,
            address: customer.address,
          },
          payment: {
            id: payment.id,
            amount,
            method,
            note,
          },
          totals: {
            creditSales: formatCents(creditSalesCents),
            totalReceived: formatCents(paidBeforeCents + amountCents),
            remainingAfter: formatCents(plan.remainingAfterCents),
          },
          allocations: plan.allocations.map((allocation) => ({
            documentId: allocation.documentId,
            documentNumber: allocation.documentNumber,
            amount: formatCents(allocation.amountCents),
          })),
        };
        await txn.creditPaymentReceipt.create({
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
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new CreditPaymentError(
        "This payment was already recorded",
        409,
        "IDEMPOTENCY_CONFLICT"
      );
    }
    throw err;
  });

  const [profile, payment] = await Promise.all([
    getCreditProfile(tenantId, customerId),
    getCreditPaymentRow(tenantId, customerId, result.paymentId),
  ]);
  if (!profile || !payment) {
    throw new CreditPaymentError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  }
  const documentIds = [...new Set(payment.allocations.map((allocation) => allocation.documentId))];
  const updatedReceipts = await getReceiptCreditBalances(tenantId, customerId, documentIds);

  return {
    payment,
    profile,
    updatedReceipts,
    replayed: result.replayed,
    receiptGenerated: payment.receipt !== null,
  };
}
