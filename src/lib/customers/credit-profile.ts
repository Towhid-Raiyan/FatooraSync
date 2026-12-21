import type { Prisma, ReceiptPaymentMethod } from "@prisma/client";
import { withTenant, type TenantClient } from "@/lib/db/tenant-context";
import { PAGE_SIZE } from "@/lib/receipts/constants";
import {
  formatCents,
  formatCreditPaymentReceiptNumber,
  moneyToCents,
  receiptRemainingCents,
  totalOutstandingCents,
} from "./credit";
import type {
  CreditActivityEvent,
  CreditPaymentAllocationRow,
  CreditPaymentMethodValue,
  CreditPaymentReceiptRef,
  CreditPaymentRow,
  CreditPaymentsResult,
  CreditProfile,
  CreditProfileCustomer,
  CreditProfileSummary,
  CustomerReceiptRow,
  CustomerReceiptsResult,
  ReceiptCreditBalanceUpdate,
} from "./credit-types";
import type {
  CreditPaymentReceiptSnapshot,
  StoredCreditPaymentReceipt,
} from "./credit-receipt";

export const CREDIT_TIMELINE_LIMIT = 50;
const MAX_PAGE = 1_000_000;

export function parsePageParam(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(Math.floor(parsed), MAX_PAGE) : 1;
}

export function parsePageFromUrl(url: string | URL): number {
  const parsedUrl = typeof url === "string" ? new URL(url) : url;
  return parsePageParam(parsedUrl.searchParams.get("page"));
}

function serializeCustomer(customer: {
  id: string;
  name: string;
  vatId: string | null;
  crNumber: string | null;
  phone: string | null;
  address: string | null;
  isActive: boolean;
  isWalkIn: boolean;
  createdAt: Date;
}): CreditProfileCustomer {
  return {
    id: customer.id,
    name: customer.name,
    vatId: customer.vatId,
    crNumber: customer.crNumber,
    phone: customer.phone,
    address: customer.address,
    isActive: customer.isActive,
    isWalkIn: customer.isWalkIn,
    createdAt: customer.createdAt.toISOString(),
  };
}

async function findProfileCustomer(tx: TenantClient, customerId: string) {
  const customer = await tx.customer.findFirst({ where: { id: customerId } });
  // The system Walk-in Customer has no credit profile and cannot be opened or paid.
  if (!customer || customer.isWalkIn) return null;
  return customer;
}

interface SaleForLedger {
  id: string;
  number: number;
  createdAt: Date;
  grandTotalCents: number;
}

interface PaymentForLedger {
  id: string;
  createdAt: Date;
  amountCents: number;
}

type RunningEvent =
  | { atMs: number; rank: 0; tie: string; kind: "SALE"; id: string; amountCents: number }
  | { atMs: number; rank: 1; tie: string; kind: "PAYMENT"; id: string; amountCents: number };

function chronologicalEvents(sales: SaleForLedger[], payments: PaymentForLedger[]): RunningEvent[] {
  const events: RunningEvent[] = [
    ...sales.map((sale) => ({
      atMs: sale.createdAt.getTime(),
      rank: 0 as const,
      tie: String(sale.number).padStart(12, "0"),
      kind: "SALE" as const,
      id: sale.id,
      amountCents: sale.grandTotalCents,
    })),
    ...payments.map((payment) => ({
      atMs: payment.createdAt.getTime(),
      rank: 1 as const,
      tie: payment.id,
      kind: "PAYMENT" as const,
      id: payment.id,
      amountCents: payment.amountCents,
    })),
  ];
  return events.sort((a, b) => a.atMs - b.atMs || a.rank - b.rank || a.tie.localeCompare(b.tie));
}

/** Running outstanding credit immediately after each payment, in halalas. */
function computePaymentBalances(sales: SaleForLedger[], payments: PaymentForLedger[]): Map<string, number> {
  let running = 0;
  const balances = new Map<string, number>();
  for (const event of chronologicalEvents(sales, payments)) {
    if (event.kind === "SALE") {
      running += event.amountCents;
    } else {
      running = Math.max(0, running - event.amountCents);
      balances.set(event.id, running);
    }
  }
  return balances;
}

async function loadPaymentBalances(
  tx: TenantClient,
  customerId: string
): Promise<Map<string, number>> {
  const [creditDocs, payments] = await Promise.all([
    tx.document.findMany({
      where: { customerId, type: "SALES_RECEIPT", paymentMethod: "CREDIT" },
      select: { id: true, number: true, createdAt: true, grandTotal: true },
    }),
    tx.creditPayment.findMany({
      where: { customerId },
      select: { id: true, amount: true, createdAt: true },
    }),
  ]);
  return computePaymentBalances(
    creditDocs.map((doc) => ({
      id: doc.id,
      number: doc.number,
      createdAt: doc.createdAt,
      grandTotalCents: moneyToCents(doc.grandTotal),
    })),
    payments.map((payment) => ({
      id: payment.id,
      createdAt: payment.createdAt,
      amountCents: moneyToCents(payment.amount),
    }))
  );
}

function receiptRef(receipt: { id: string; paymentId: string; number: number } | null): CreditPaymentReceiptRef | null {
  if (!receipt) return null;
  return {
    id: receipt.id,
    paymentId: receipt.paymentId,
    number: receipt.number,
    receiptNumber: formatCreditPaymentReceiptNumber(receipt.number),
  };
}

function serializePaymentAllocations(
  allocations: { documentId: string; amount: Prisma.Decimal; document: { number: number } }[]
): CreditPaymentAllocationRow[] {
  return allocations.map((allocation) => ({
    documentId: allocation.documentId,
    documentNumber: allocation.document.number,
    amount: formatCents(moneyToCents(allocation.amount)),
  }));
}

function serializePaymentRow(
  payment: {
    id: string;
    customerId: string;
    amount: Prisma.Decimal;
    method: "CASH" | "BANK";
    note: string | null;
    createdAt: Date;
    receipt: { id: string; paymentId: string; number: number } | null;
    allocations: { documentId: string; amount: Prisma.Decimal; document: { number: number } }[];
    createdByUser: { email: string } | null;
  },
  remainingAfterCents: number
): CreditPaymentRow {
  return {
    id: payment.id,
    customerId: payment.customerId,
    amount: formatCents(moneyToCents(payment.amount)),
    method: payment.method as CreditPaymentMethodValue,
    note: payment.note,
    createdAt: payment.createdAt.toISOString(),
    remainingAfter: formatCents(remainingAfterCents),
    receipt: receiptRef(payment.receipt),
    allocations: serializePaymentAllocations(payment.allocations),
    createdByEmail: payment.createdByUser?.email ?? null,
  };
}

const PAYMENT_ROW_SELECT = {
  id: true,
  customerId: true,
  amount: true,
  method: true,
  note: true,
  createdAt: true,
  receipt: { select: { id: true, paymentId: true, number: true } },
  allocations: {
    select: {
      documentId: true,
      amount: true,
      document: { select: { number: true } },
    },
  },
  createdByUser: { select: { email: true } },
} satisfies Prisma.CreditPaymentSelect;

export async function getCreditProfile(tenantId: string, customerId: string): Promise<CreditProfile | null> {
  return withTenant(tenantId, async (tx) => {
    const customer = await findProfileCustomer(tx, customerId);
    if (!customer) return null;

    const [purchaseAggregate, lastPurchase, creditDocs, payments] = await Promise.all([
      tx.document.aggregate({
        where: { customerId, type: "SALES_RECEIPT" },
        _count: { _all: true },
        _sum: { grandTotal: true },
      }),
      tx.document.findFirst({
        where: { customerId, type: "SALES_RECEIPT" },
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        select: { createdAt: true, number: true },
      }),
      tx.document.findMany({
        where: { customerId, type: "SALES_RECEIPT", paymentMethod: "CREDIT" },
        orderBy: [{ createdAt: "asc" }, { number: "asc" }],
        select: {
          id: true,
          number: true,
          createdAt: true,
          grandTotal: true,
          creditPaymentAllocations: { select: { amount: true } },
        },
      }),
      tx.creditPayment.findMany({
        where: { customerId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: PAYMENT_ROW_SELECT,
      }),
    ]);

    const creditReceipts = creditDocs.map((doc) => {
      const grandTotalCents = moneyToCents(doc.grandTotal);
      const allocatedCents = doc.creditPaymentAllocations.reduce((sum, a) => sum + moneyToCents(a.amount), 0);
      return {
        id: doc.id,
        number: doc.number,
        createdAt: doc.createdAt,
        grandTotalCents,
        allocatedCents,
      };
    });
    const creditSalesCents = creditReceipts.reduce((sum, doc) => sum + doc.grandTotalCents, 0);
    const outstandingCents = totalOutstandingCents(creditReceipts);
    const paidCents = payments.reduce((sum, payment) => sum + moneyToCents(payment.amount), 0);

    const salesForLedger: SaleForLedger[] = creditReceipts.map((doc) => ({
      id: doc.id,
      number: doc.number,
      createdAt: doc.createdAt,
      grandTotalCents: doc.grandTotalCents,
    }));
    const paymentsForLedger: PaymentForLedger[] = payments.map((payment) => ({
      id: payment.id,
      createdAt: payment.createdAt,
      amountCents: moneyToCents(payment.amount),
    }));

    const sortedEvents = chronologicalEvents(salesForLedger, paymentsForLedger);
    const creditDocsById = new Map(creditReceipts.map((doc) => [doc.id, doc]));
    const paymentsById = new Map(payments.map((payment) => [payment.id, payment]));
    let running = 0;
    const allEvents: CreditActivityEvent[] = sortedEvents.map((event) => {
      if (event.kind === "SALE") {
        running += event.amountCents;
        const doc = creditDocsById.get(event.id)!;
        return {
          id: `sale:${event.id}`,
          kind: "SALE",
          at: doc.createdAt.toISOString(),
          documentId: doc.id,
          documentNumber: doc.number,
          amount: formatCents(event.amountCents),
          runningBalance: formatCents(running),
        };
      }
      running = Math.max(0, running - event.amountCents);
      const payment = paymentsById.get(event.id)!;
      return {
        id: `payment:${event.id}`,
        kind: "PAYMENT",
        at: payment.createdAt.toISOString(),
        paymentId: payment.id,
        amount: formatCents(event.amountCents),
        method: payment.method as CreditPaymentMethodValue,
        note: payment.note,
        receipt: receiptRef(payment.receipt),
        allocations: serializePaymentAllocations(payment.allocations),
        runningBalance: formatCents(running),
      };
    });
    const timeline = allEvents.slice(-CREDIT_TIMELINE_LIMIT).reverse();

    const status: CreditProfileSummary["status"] =
      creditSalesCents === 0 ? "none" : outstandingCents > 0 ? "open" : "cleared";

    return {
      customer: serializeCustomer(customer),
      summary: {
        purchaseCount: purchaseAggregate._count._all,
        purchaseTotal: formatCents(moneyToCents(purchaseAggregate._sum.grandTotal ?? 0)),
        creditSalesTotal: formatCents(creditSalesCents),
        creditReceiptCount: creditReceipts.length,
        openCreditReceiptCount: creditReceipts.filter((doc) => receiptRemainingCents(doc) > 0).length,
        paidTotal: formatCents(paidCents),
        paymentCount: payments.length,
        outstanding: formatCents(outstandingCents),
        lastPurchaseAt: lastPurchase ? lastPurchase.createdAt.toISOString() : null,
        lastPurchaseNumber: lastPurchase ? lastPurchase.number : null,
        status,
      },
      timeline,
      timelineTotal: allEvents.length,
    };
  });
}

export async function listCustomerReceipts(
  tenantId: string,
  customerId: string,
  pageInput: unknown = 1
): Promise<CustomerReceiptsResult | null> {
  const page = parsePageParam(pageInput);
  return withTenant(tenantId, async (tx) => {
    const customer = await findProfileCustomer(tx, customerId);
    if (!customer) return null;

    const where: Prisma.DocumentWhereInput = { customerId, type: "SALES_RECEIPT" };
    const [total, documents] = await Promise.all([
      tx.document.count({ where }),
      tx.document.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          number: true,
          createdAt: true,
          grandTotal: true,
          paymentMethod: true,
          lines: { select: { quantity: true } },
          creditPaymentAllocations: { select: { amount: true } },
        },
      }),
    ]);

    const receipts: CustomerReceiptRow[] = documents.map((doc) => {
      const itemCount = Math.round(doc.lines.reduce((sum, line) => sum + Number(line.quantity), 0) * 1000) / 1000;
      const grandTotalCents = moneyToCents(doc.grandTotal);
      const allocatedCents = doc.creditPaymentAllocations.reduce((sum, allocation) => sum + moneyToCents(allocation.amount), 0);
      const isCredit = doc.paymentMethod === "CREDIT";
      return {
        id: doc.id,
        number: doc.number,
        createdAt: doc.createdAt.toISOString(),
        grandTotal: formatCents(grandTotalCents),
        paymentMethod: doc.paymentMethod as ReceiptPaymentMethod | null,
        itemCount,
        creditRemaining: isCredit
          ? formatCents(receiptRemainingCents({ grandTotalCents, allocatedCents }))
          : null,
        creditPaid: isCredit ? formatCents(allocatedCents) : null,
      };
    });

    return { receipts, total, page, pageSize: PAGE_SIZE };
  });
}

export async function listCreditPayments(
  tenantId: string,
  customerId: string,
  pageInput: unknown = 1
): Promise<CreditPaymentsResult | null> {
  const page = parsePageParam(pageInput);
  return withTenant(tenantId, async (tx) => {
    const customer = await findProfileCustomer(tx, customerId);
    if (!customer) return null;

    const where: Prisma.CreditPaymentWhereInput = { customerId };
    const [total, payments, balances] = await Promise.all([
      tx.creditPayment.count({ where }),
      tx.creditPayment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: PAYMENT_ROW_SELECT,
      }),
      loadPaymentBalances(tx, customerId),
    ]);

    return {
      payments: payments.map((payment) =>
        serializePaymentRow(payment, balances.get(payment.id) ?? 0)
      ),
      total,
      page,
      pageSize: PAGE_SIZE,
    };
  });
}

/** The payment row after a recorded/replayed payment, with current running balance. */
export async function getCreditPaymentRow(
  tenantId: string,
  customerId: string,
  paymentId: string
): Promise<CreditPaymentRow | null> {
  return withTenant(tenantId, async (tx) => {
    const [payment, balances] = await Promise.all([
      tx.creditPayment.findFirst({
        where: { id: paymentId, customerId },
        select: PAYMENT_ROW_SELECT,
      }),
      loadPaymentBalances(tx, customerId),
    ]);
    if (!payment) return null;
    return serializePaymentRow(payment, balances.get(payment.id) ?? 0);
  });
}

/** Stored optional receipt snapshot, keyed by its CreditPayment id. */
export async function getStoredCreditPaymentReceipt(
  tenantId: string,
  paymentId: string
): Promise<StoredCreditPaymentReceipt | null> {
  return withTenant(tenantId, async (tx) => {
    const receipt = await tx.creditPaymentReceipt.findFirst({
      where: { paymentId },
      select: { id: true, paymentId: true, number: true, snapshot: true, createdAt: true },
    });
    if (!receipt) return null;
    return {
      id: receipt.id,
      paymentId: receipt.paymentId,
      number: receipt.number,
      receiptNumber: formatCreditPaymentReceiptNumber(receipt.number),
      createdAt: receipt.createdAt.toISOString(),
      snapshot: receipt.snapshot as unknown as CreditPaymentReceiptSnapshot,
    };
  });
}

/** Current remaining/paid balances for the given credit receipts after a payment. */
export async function getReceiptCreditBalances(
  tenantId: string,
  customerId: string,
  documentIds: string[]
): Promise<ReceiptCreditBalanceUpdate[]> {
  if (documentIds.length === 0) return [];
  return withTenant(tenantId, async (tx) => {
    const docs = await tx.document.findMany({
      where: {
        id: { in: documentIds },
        customerId,
        type: "SALES_RECEIPT",
        paymentMethod: "CREDIT",
      },
      select: { id: true, grandTotal: true, creditPaymentAllocations: { select: { amount: true } } },
    });
    return docs.map((doc) => {
      const grandTotalCents = moneyToCents(doc.grandTotal);
      const allocatedCents = doc.creditPaymentAllocations.reduce((sum, allocation) => sum + moneyToCents(allocation.amount), 0);
      return {
        documentId: doc.id,
        creditRemaining: formatCents(receiptRemainingCents({ grandTotalCents, allocatedCents })),
        creditPaid: formatCents(allocatedCents),
      };
    });
  });
}
