import type { Prisma } from "@prisma/client";
import { withTenant, type TenantClient } from "@/lib/db/tenant-context";
import { PAGE_SIZE } from "@/lib/receipts/constants";
import {
  formatCents,
  formatSupplierCreditPaymentReceiptNumber,
  moneyToCents,
  receiptRemainingCents,
  totalOutstandingCents,
} from "./credit";
import type {
  PurchasePaymentMethodValue,
  SupplierCreditActivityEvent,
  SupplierCreditPaymentAllocationRow,
  SupplierCreditPaymentMethodValue,
  SupplierCreditPaymentReceiptRef,
  SupplierCreditPaymentRow,
  SupplierCreditPaymentsResult,
  SupplierCreditProfile,
  SupplierCreditProfileSupplier,
  SupplierCreditProfileSummary,
  SupplierReceiptCreditBalanceUpdate,
  SupplierReceiptRow,
  SupplierReceiptsResult,
} from "./credit-types";
import type {
  SupplierCreditPaymentReceiptSnapshot,
  StoredSupplierCreditPaymentReceipt,
} from "./credit-receipt";

export const SUPPLIER_CREDIT_TIMELINE_LIMIT = 50;
const MAX_PAGE = 1_000_000;

export function parsePageParam(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(Math.floor(parsed), MAX_PAGE) : 1;
}

export function parsePageFromUrl(url: string | URL): number {
  const parsedUrl = typeof url === "string" ? new URL(url) : url;
  return parsePageParam(parsedUrl.searchParams.get("page"));
}

function serializeSupplier(supplier: {
  id: string;
  name: string;
  vatId: string | null;
  crNumber: string | null;
  phone: string | null;
  address: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): SupplierCreditProfileSupplier {
  return {
    id: supplier.id,
    name: supplier.name,
    vatId: supplier.vatId,
    crNumber: supplier.crNumber,
    phone: supplier.phone,
    address: supplier.address,
    isActive: supplier.isActive,
    createdAt: supplier.createdAt.toISOString(),
    updatedAt: supplier.updatedAt.toISOString(),
  };
}

async function findProfileSupplier(tx: TenantClient, supplierId: string) {
  return tx.supplier.findFirst({ where: { id: supplierId } });
}

interface PurchaseForLedger {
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
  | { atMs: number; rank: 0; tie: string; kind: "PURCHASE"; id: string; amountCents: number }
  | { atMs: number; rank: 1; tie: string; kind: "PAYMENT"; id: string; amountCents: number };

function chronologicalEvents(purchases: PurchaseForLedger[], payments: PaymentForLedger[]): RunningEvent[] {
  const events: RunningEvent[] = [
    ...purchases.map((purchase) => ({
      atMs: purchase.createdAt.getTime(),
      rank: 0 as const,
      tie: String(purchase.number).padStart(12, "0"),
      kind: "PURCHASE" as const,
      id: purchase.id,
      amountCents: purchase.grandTotalCents,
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

/** Running outstanding payable immediately after each payment, in halalas. */
function computePaymentBalances(purchases: PurchaseForLedger[], payments: PaymentForLedger[]): Map<string, number> {
  let running = 0;
  const balances = new Map<string, number>();
  for (const event of chronologicalEvents(purchases, payments)) {
    if (event.kind === "PURCHASE") {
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
  supplierId: string
): Promise<Map<string, number>> {
  const [creditPurchases, payments] = await Promise.all([
    tx.purchaseReceipt.findMany({
      where: { supplierId, paymentMethod: "CREDIT" },
      select: { id: true, number: true, createdAt: true, grandTotal: true },
    }),
    tx.supplierCreditPayment.findMany({
      where: { supplierId },
      select: { id: true, amount: true, createdAt: true },
    }),
  ]);
  return computePaymentBalances(
    creditPurchases.map((purchase) => ({
      id: purchase.id,
      number: purchase.number,
      createdAt: purchase.createdAt,
      grandTotalCents: moneyToCents(purchase.grandTotal),
    })),
    payments.map((payment) => ({
      id: payment.id,
      createdAt: payment.createdAt,
      amountCents: moneyToCents(payment.amount),
    }))
  );
}

function receiptRef(
  receipt: { id: string; paymentId: string; number: number } | null
): SupplierCreditPaymentReceiptRef | null {
  if (!receipt) return null;
  return {
    id: receipt.id,
    paymentId: receipt.paymentId,
    number: receipt.number,
    receiptNumber: formatSupplierCreditPaymentReceiptNumber(receipt.number),
  };
}

function serializePaymentAllocations(
  allocations: {
    purchaseReceiptId: string;
    amount: Prisma.Decimal;
    purchaseReceipt: { number: number };
  }[]
): SupplierCreditPaymentAllocationRow[] {
  return allocations.map((allocation) => ({
    purchaseReceiptId: allocation.purchaseReceiptId,
    purchaseReceiptNumber: allocation.purchaseReceipt.number,
    amount: formatCents(moneyToCents(allocation.amount)),
  }));
}

function serializePaymentRow(
  payment: {
    id: string;
    supplierId: string;
    amount: Prisma.Decimal;
    method: "CASH" | "BANK";
    note: string | null;
    createdAt: Date;
    receipt: { id: string; paymentId: string; number: number } | null;
    allocations: {
      purchaseReceiptId: string;
      amount: Prisma.Decimal;
      purchaseReceipt: { number: number };
    }[];
    createdByUser: { email: string } | null;
  },
  remainingAfterCents: number
): SupplierCreditPaymentRow {
  return {
    id: payment.id,
    supplierId: payment.supplierId,
    amount: formatCents(moneyToCents(payment.amount)),
    method: payment.method as SupplierCreditPaymentMethodValue,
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
  supplierId: true,
  amount: true,
  method: true,
  note: true,
  createdAt: true,
  receipt: { select: { id: true, paymentId: true, number: true } },
  allocations: {
    select: {
      purchaseReceiptId: true,
      amount: true,
      purchaseReceipt: { select: { number: true } },
    },
  },
  createdByUser: { select: { email: true } },
} satisfies Prisma.SupplierCreditPaymentSelect;

export async function getSupplierCreditProfile(
  tenantId: string,
  supplierId: string
): Promise<SupplierCreditProfile | null> {
  return withTenant(tenantId, async (tx) => {
    const supplier = await findProfileSupplier(tx, supplierId);
    if (!supplier) return null;

    const [purchaseAggregate, lastPurchase, creditPurchases, payments] = await Promise.all([
      tx.purchaseReceipt.aggregate({
        where: { supplierId },
        _count: { _all: true },
        _sum: { grandTotal: true },
      }),
      tx.purchaseReceipt.findFirst({
        where: { supplierId },
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        select: { createdAt: true, number: true },
      }),
      tx.purchaseReceipt.findMany({
        where: { supplierId, paymentMethod: "CREDIT" },
        orderBy: [{ createdAt: "asc" }, { number: "asc" }],
        select: {
          id: true,
          number: true,
          createdAt: true,
          grandTotal: true,
          supplierCreditPaymentAllocations: { select: { amount: true } },
        },
      }),
      tx.supplierCreditPayment.findMany({
        where: { supplierId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: PAYMENT_ROW_SELECT,
      }),
    ]);

    const creditReceipts = creditPurchases.map((purchase) => {
      const grandTotalCents = moneyToCents(purchase.grandTotal);
      const allocatedCents = purchase.supplierCreditPaymentAllocations.reduce(
        (sum, allocation) => sum + moneyToCents(allocation.amount),
        0
      );
      return {
        id: purchase.id,
        number: purchase.number,
        createdAt: purchase.createdAt,
        grandTotalCents,
        allocatedCents,
      };
    });
    const creditPurchasesCents = creditReceipts.reduce((sum, purchase) => sum + purchase.grandTotalCents, 0);
    const outstandingCents = totalOutstandingCents(creditReceipts);
    const paidCents = payments.reduce((sum, payment) => sum + moneyToCents(payment.amount), 0);

    const purchasesForLedger: PurchaseForLedger[] = creditReceipts.map((purchase) => ({
      id: purchase.id,
      number: purchase.number,
      createdAt: purchase.createdAt,
      grandTotalCents: purchase.grandTotalCents,
    }));
    const paymentsForLedger: PaymentForLedger[] = payments.map((payment) => ({
      id: payment.id,
      createdAt: payment.createdAt,
      amountCents: moneyToCents(payment.amount),
    }));

    const sortedEvents = chronologicalEvents(purchasesForLedger, paymentsForLedger);
    const purchasesById = new Map(creditReceipts.map((purchase) => [purchase.id, purchase]));
    const paymentsById = new Map(payments.map((payment) => [payment.id, payment]));
    let running = 0;
    const allEvents: SupplierCreditActivityEvent[] = sortedEvents.map((event) => {
      if (event.kind === "PURCHASE") {
        running += event.amountCents;
        const purchase = purchasesById.get(event.id)!;
        return {
          id: `purchase:${event.id}`,
          kind: "PURCHASE",
          at: purchase.createdAt.toISOString(),
          purchaseReceiptId: purchase.id,
          purchaseReceiptNumber: purchase.number,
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
        method: payment.method as SupplierCreditPaymentMethodValue,
        note: payment.note,
        receipt: receiptRef(payment.receipt),
        allocations: serializePaymentAllocations(payment.allocations),
        runningBalance: formatCents(running),
      };
    });
    const timeline = allEvents.slice(-SUPPLIER_CREDIT_TIMELINE_LIMIT).reverse();

    const status: SupplierCreditProfileSummary["status"] =
      creditPurchasesCents === 0 ? "none" : outstandingCents > 0 ? "open" : "cleared";

    return {
      supplier: serializeSupplier(supplier),
      summary: {
        purchaseCount: purchaseAggregate._count._all,
        purchaseTotal: formatCents(moneyToCents(purchaseAggregate._sum.grandTotal ?? 0)),
        creditPurchasesTotal: formatCents(creditPurchasesCents),
        creditReceiptCount: creditReceipts.length,
        openCreditReceiptCount: creditReceipts.filter((purchase) => receiptRemainingCents(purchase) > 0).length,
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

export async function listSupplierReceipts(
  tenantId: string,
  supplierId: string,
  pageInput: unknown = 1
): Promise<SupplierReceiptsResult | null> {
  const page = parsePageParam(pageInput);
  return withTenant(tenantId, async (tx) => {
    const supplier = await findProfileSupplier(tx, supplierId);
    if (!supplier) return null;

    const where: Prisma.PurchaseReceiptWhereInput = { supplierId };
    const [total, receipts] = await Promise.all([
      tx.purchaseReceipt.count({ where }),
      tx.purchaseReceipt.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          number: true,
          supplierReceiptNumber: true,
          createdAt: true,
          updatedAt: true,
          purchaseDate: true,
          grandTotal: true,
          paymentMethod: true,
          lines: { select: { quantity: true } },
          supplierCreditPaymentAllocations: { select: { amount: true } },
        },
      }),
    ]);

    const rows: SupplierReceiptRow[] = receipts.map((receipt) => {
      const itemCount =
        Math.round(receipt.lines.reduce((sum, line) => sum + Number(line.quantity), 0) * 1000) / 1000;
      const grandTotalCents = moneyToCents(receipt.grandTotal);
      const allocatedCents = receipt.supplierCreditPaymentAllocations.reduce(
        (sum, allocation) => sum + moneyToCents(allocation.amount),
        0
      );
      const isCredit = receipt.paymentMethod === "CREDIT";
      return {
        id: receipt.id,
        number: receipt.number,
        supplierReceiptNumber: receipt.supplierReceiptNumber,
        createdAt: receipt.createdAt.toISOString(),
        updatedAt: receipt.updatedAt.toISOString(),
        purchaseDate: receipt.purchaseDate.toISOString(),
        grandTotal: formatCents(grandTotalCents),
        paymentMethod: receipt.paymentMethod as PurchasePaymentMethodValue,
        itemCount,
        creditRemaining: isCredit
          ? formatCents(receiptRemainingCents({ grandTotalCents, allocatedCents }))
          : null,
        creditPaid: isCredit ? formatCents(allocatedCents) : null,
      };
    });

    return { receipts: rows, total, page, pageSize: PAGE_SIZE };
  });
}

export async function listSupplierCreditPayments(
  tenantId: string,
  supplierId: string,
  pageInput: unknown = 1
): Promise<SupplierCreditPaymentsResult | null> {
  const page = parsePageParam(pageInput);
  return withTenant(tenantId, async (tx) => {
    const supplier = await findProfileSupplier(tx, supplierId);
    if (!supplier) return null;

    const where: Prisma.SupplierCreditPaymentWhereInput = { supplierId };
    const [total, payments, balances] = await Promise.all([
      tx.supplierCreditPayment.count({ where }),
      tx.supplierCreditPayment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: PAYMENT_ROW_SELECT,
      }),
      loadPaymentBalances(tx, supplierId),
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
export async function getSupplierCreditPaymentRow(
  tenantId: string,
  supplierId: string,
  paymentId: string
): Promise<SupplierCreditPaymentRow | null> {
  return withTenant(tenantId, async (tx) => {
    const [payment, balances] = await Promise.all([
      tx.supplierCreditPayment.findFirst({
        where: { id: paymentId, supplierId },
        select: PAYMENT_ROW_SELECT,
      }),
      loadPaymentBalances(tx, supplierId),
    ]);
    if (!payment) return null;
    return serializePaymentRow(payment, balances.get(payment.id) ?? 0);
  });
}

/** Stored optional receipt snapshot, keyed by its SupplierCreditPayment id. */
export async function getStoredSupplierCreditPaymentReceipt(
  tenantId: string,
  paymentId: string
): Promise<StoredSupplierCreditPaymentReceipt | null> {
  return withTenant(tenantId, async (tx) => {
    const receipt = await tx.supplierCreditPaymentReceipt.findFirst({
      where: { paymentId },
      select: { id: true, paymentId: true, number: true, snapshot: true, createdAt: true },
    });
    if (!receipt) return null;
    return {
      id: receipt.id,
      paymentId: receipt.paymentId,
      number: receipt.number,
      receiptNumber: formatSupplierCreditPaymentReceiptNumber(receipt.number),
      createdAt: receipt.createdAt.toISOString(),
      snapshot: receipt.snapshot as unknown as SupplierCreditPaymentReceiptSnapshot,
    };
  });
}

/** Current remaining/paid balances for the given credit purchase receipts after a payment. */
export async function getSupplierReceiptCreditBalances(
  tenantId: string,
  supplierId: string,
  purchaseReceiptIds: string[]
): Promise<SupplierReceiptCreditBalanceUpdate[]> {
  if (purchaseReceiptIds.length === 0) return [];
  return withTenant(tenantId, async (tx) => {
    const receipts = await tx.purchaseReceipt.findMany({
      where: {
        id: { in: purchaseReceiptIds },
        supplierId,
        paymentMethod: "CREDIT",
      },
      select: {
        id: true,
        grandTotal: true,
        supplierCreditPaymentAllocations: { select: { amount: true } },
      },
    });
    return receipts.map((receipt) => {
      const grandTotalCents = moneyToCents(receipt.grandTotal);
      const allocatedCents = receipt.supplierCreditPaymentAllocations.reduce(
        (sum, allocation) => sum + moneyToCents(allocation.amount),
        0
      );
      return {
        purchaseReceiptId: receipt.id,
        creditRemaining: formatCents(receiptRemainingCents({ grandTotalCents, allocatedCents })),
        creditPaid: formatCents(allocatedCents),
      };
    });
  });
}
