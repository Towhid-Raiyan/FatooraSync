"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Supplier } from "@prisma/client";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EyeIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SupplierFormDialog } from "@/components/suppliers/supplier-form-dialog";
import { SupplierCreditPaymentReceiptDialog } from "@/components/suppliers/supplier-credit-payment-receipt-dialog";
import { SupplierRecordCreditPaymentDialog } from "@/components/suppliers/supplier-record-credit-payment-dialog";
import { PurchaseDetailModal } from "@/components/inventory/purchase-detail-modal";
import { useLocale } from "@/lib/i18n/language-provider";
import { useToast } from "@/lib/toast/toast-provider";
import { formatRiyadhDate, formatRiyadhDateTime } from "@/lib/format-datetime";
import { moneyToCents } from "@/lib/suppliers/credit";
import type {
  PurchasePaymentMethodValue,
  RecordSupplierCreditPaymentResult,
  SupplierCreditPaymentsResult,
  SupplierCreditProfile,
  SupplierCreditProfileSummary,
  SupplierReceiptCreditBalanceUpdate,
  SupplierReceiptsResult,
  SupplierReceiptRow,
} from "@/lib/suppliers/credit-types";
import { cn } from "@/lib/utils";

const PAYMENT_BADGE_CLASS: Record<PurchasePaymentMethodValue, string> = {
  CASH: "border-emerald-200 bg-emerald-50 text-emerald-700",
  BANK: "border-sky-200 bg-sky-50 text-sky-700",
  CREDIT: "border-amber-200 bg-amber-50 text-amber-700",
};

const CARD_CLASS =
  "gap-0 overflow-hidden border border-border-subtle py-0 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

function hasOpenAmount(amount: string): boolean {
  return amount !== "0.00";
}

function LoadErrorBlock({
  message,
  retryLabel,
  onRetry,
}: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2.5 px-4 py-10 text-center">
      <p role="alert" className="text-sm text-red-600">
        {message}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  );
}

function PaginationFooter({
  page,
  total,
  pageSize,
  loading,
  onPage,
}: {
  page: number;
  total: number;
  pageSize: number;
  loading: boolean;
  onPage: (page: number) => void;
}) {
  const { dict } = useLocale();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-4 py-3 text-xs text-muted-fg">
      <span>{dict.common.totalMatches(total)}</span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1 || loading}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeftIcon className="size-3.5 rtl:rotate-180" aria-hidden />
          {dict.common.previous}
        </Button>
        <span className="tabular-nums">{dict.common.pageOf(page, totalPages)}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages || loading}
          onClick={() => onPage(page + 1)}
        >
          {dict.common.next}
          <ChevronRightIcon className="size-3.5 rtl:rotate-180" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

export function SupplierCreditProfileClient({
  initialProfile,
  initialReceipts,
  initialPayments,
  canManageCatalog,
}: {
  initialProfile: SupplierCreditProfile;
  initialReceipts: SupplierReceiptsResult;
  initialPayments: SupplierCreditPaymentsResult;
  canManageCatalog: boolean;
}) {
  const { dict } = useLocale();
  const { toast } = useToast();
  const credit = dict.supplierCredit;
  const supplierId = initialProfile.supplier.id;

  const [profile, setProfile] = useState(initialProfile);
  const [receipts, setReceipts] = useState(initialReceipts);
  const [payments, setPayments] = useState(initialPayments);
  const [receiptsLoading, setReceiptsLoading] = useState(false);
  const [receiptsError, setReceiptsError] = useState<string | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [detailReceiptId, setDetailReceiptId] = useState<string | null>(null);
  const [storedReceiptPaymentId, setStoredReceiptPaymentId] = useState<string | null>(null);

  const receiptsRequestRef = useRef(0);
  const paymentsRequestRef = useRef(0);
  const profileRequestRef = useRef(0);

  const { supplier, summary, timeline } = profile;
  const outstandingCents = useMemo(() => {
    try {
      return moneyToCents(summary.outstanding);
    } catch {
      return 0;
    }
  }, [summary.outstanding]);
  const creditPurchasesCents = useMemo(() => {
    try {
      return moneyToCents(summary.creditPurchasesTotal);
    } catch {
      return 0;
    }
  }, [summary.creditPurchasesTotal]);
  const progressPercent =
    creditPurchasesCents > 0 && summary.status === "cleared"
      ? 100
      : creditPurchasesCents > 0
        ? Math.min(
            100,
            Math.max(0, Math.round((Number(summary.paidTotal) / Number(summary.creditPurchasesTotal)) * 100))
          )
        : 0;

  function money(amount: string) {
    return `${amount} ${credit.currency}`;
  }

  function paymentLabel(method: PurchasePaymentMethodValue) {
    return method === "CASH"
      ? dict.documentForm.payment.cash
      : method === "BANK"
        ? dict.documentForm.payment.bank
        : dict.documentForm.payment.credit;
  }

  function paymentBadge(method: PurchasePaymentMethodValue | null) {
    if (!method) return null;
    return (
      <Badge variant="outline" className={PAYMENT_BADGE_CLASS[method]}>
        {paymentLabel(method)}
      </Badge>
    );
  }

  function creditStatusBadge(summaryValue: SupplierCreditProfileSummary) {
    const label =
      summaryValue.status === "open"
        ? credit.creditSupplierBadge
        : summaryValue.status === "cleared"
          ? credit.creditClearedBadge
          : credit.noCreditBadge;
    const classes =
      summaryValue.status === "open"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : summaryValue.status === "cleared"
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : "border-border-subtle bg-muted text-muted-fg";
    return (
      <Badge variant="outline" className={classes}>
        {label}
      </Badge>
    );
  }

  function openStoredReceipt(paymentId: string) {
    setStoredReceiptPaymentId(paymentId);
  }

  async function loadReceipts(page: number) {
    const requestId = ++receiptsRequestRef.current;
    setReceiptsLoading(true);
    setReceiptsError(null);
    try {
      const response = await fetch(
        `/api/suppliers/${encodeURIComponent(supplierId)}/receipts?page=${page}`
      );
      if (!response.ok) throw new Error("load failed");
      const body: SupplierReceiptsResult = await response.json();
      if (requestId !== receiptsRequestRef.current) return;
      setReceipts(body);
    } catch {
      if (requestId === receiptsRequestRef.current) setReceiptsError(credit.receiptsLoadError);
    } finally {
      if (requestId === receiptsRequestRef.current) setReceiptsLoading(false);
    }
  }

  async function loadPayments(page: number) {
    const requestId = ++paymentsRequestRef.current;
    setPaymentsLoading(true);
    setPaymentsError(null);
    try {
      const response = await fetch(
        `/api/suppliers/${encodeURIComponent(supplierId)}/credit-payments?page=${page}`
      );
      if (!response.ok) throw new Error("load failed");
      const body: SupplierCreditPaymentsResult = await response.json();
      if (requestId !== paymentsRequestRef.current) return;
      setPayments(body);
    } catch {
      if (requestId === paymentsRequestRef.current) setPaymentsError(credit.paymentsLoadError);
    } finally {
      if (requestId === paymentsRequestRef.current) setPaymentsLoading(false);
    }
  }

  async function refreshAllData() {
    const requestId = ++profileRequestRef.current;
    try {
      const response = await fetch(`/api/suppliers/${encodeURIComponent(supplierId)}/profile`);
      if (response.ok) {
        const body: SupplierCreditProfile = await response.json();
        if (requestId === profileRequestRef.current) setProfile(body);
      }
    } catch {
      // Keep the current profile visible; any remaining server error is shown
      // inline in the payment dialog and the next attempt can still recover.
    }
    await Promise.all([loadReceipts(receipts.page), loadPayments(payments.page)]);
  }

  function handlePaymentRecorded(result: RecordSupplierCreditPaymentResult) {
    setProfile(result.profile);
    const updates = new Map<string, SupplierReceiptCreditBalanceUpdate>(
      result.updatedReceipts.map((update) => [update.purchaseReceiptId, update])
    );
    setReceipts((prev) => ({
      ...prev,
      receipts: prev.receipts.map((receipt) => {
        const update = updates.get(receipt.id);
        if (!update) return receipt;
        return {
          ...receipt,
          creditRemaining: update.creditRemaining,
          creditPaid: update.creditPaid,
        };
      }),
    }));

    const hasReceipt = result.payment.receipt !== null;
    toast.success(hasReceipt ? credit.paymentRecordedWithReceiptToast : credit.paymentRecordedToast);
    if (hasReceipt) openStoredReceipt(result.payment.id);
    void loadPayments(1);
  }

  function handleSupplierSaved(supplierResponse: Supplier) {
    setProfile((prev) => ({
      ...prev,
      supplier: {
        ...prev.supplier,
        name: supplierResponse.name,
        vatId: supplierResponse.vatId,
        crNumber: supplierResponse.crNumber,
        phone: supplierResponse.phone,
        address: supplierResponse.address,
        isActive: supplierResponse.isActive,
        updatedAt:
          supplierResponse.updatedAt instanceof Date
            ? supplierResponse.updatedAt.toISOString()
            : prev.supplier.updatedAt,
      },
    }));
    setEditOpen(false);
    toast.success(dict.suppliers.savedToast);
  }

  const supplierForEdit = {
    id: supplier.id,
    tenantId: "",
    name: supplier.name,
    vatId: supplier.vatId,
    crNumber: supplier.crNumber,
    phone: supplier.phone,
    address: supplier.address,
    isActive: supplier.isActive,
    createdAt: new Date(supplier.createdAt),
    updatedAt: new Date(supplier.updatedAt),
  } satisfies Supplier;

  const outstandingCaption =
    summary.status === "open"
      ? credit.outstandingCreditCaptionOpen(summary.openCreditReceiptCount)
      : summary.status === "cleared"
        ? credit.outstandingCreditCaptionCleared
        : credit.outstandingCreditCaptionNone;

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
      <Link
        href="/suppliers"
        className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-body transition-colors hover:text-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeftIcon className="size-4 rtl:rotate-180" aria-hidden />
        {credit.backToSuppliers}
      </Link>

      <Card className={CARD_CLASS}>
        <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div
              aria-hidden
              className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-base font-bold text-primary sm:size-14 sm:text-lg"
            >
              {initialsOf(supplier.name)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="min-w-0 break-words text-xl font-bold text-heading">{supplier.name}</h1>
                <Badge
                  variant="outline"
                  className={
                    supplier.isActive
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-border-subtle bg-muted text-muted-fg"
                  }
                >
                  {supplier.isActive ? credit.activeBadge : credit.inactiveBadge}
                </Badge>
                {creditStatusBadge(summary)}
              </div>
              <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider text-muted-fg">
                    {credit.mobile}
                  </dt>
                  <dd className="mt-0.5 font-medium text-heading">{supplier.phone ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider text-muted-fg">
                    {credit.vatId}
                  </dt>
                  <dd className="mt-0.5 break-words font-medium text-heading">{supplier.vatId ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider text-muted-fg">
                    {credit.crNumber}
                  </dt>
                  <dd className="mt-0.5 break-words font-medium text-heading">{supplier.crNumber ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider text-muted-fg">
                    {credit.address}
                  </dt>
                  <dd className="mt-0.5 break-words font-medium text-heading">{supplier.address ?? "—"}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap lg:justify-end">
            {canManageCatalog && (
              <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
                <PencilIcon className="size-3.5" aria-hidden />
                {credit.editSupplier}
              </Button>
            )}
            {canManageCatalog && (
              <Button asChild variant="outline">
                <Link href={`/suppliers/receipts/new?supplierId=${encodeURIComponent(supplier.id)}`}>
                  {credit.newSupplierReceipt}
                </Link>
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              disabled={outstandingCents <= 0}
              title={outstandingCents <= 0 ? credit.noOutstandingCredit : undefined}
              onClick={() => setPayOpen(true)}
            >
              <PlusIcon className="size-4" aria-hidden />
              {credit.recordPayment}
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className={CARD_CLASS}>
          <div className="p-4">
            <div className="text-xs font-semibold text-muted-fg">{credit.totalPurchases}</div>
            <div className="mt-1 break-words text-xl font-bold text-heading tabular-nums">
              {money(summary.purchaseTotal)}
            </div>
            <div className="mt-1 text-[11px] text-muted-fg">
              {credit.totalPurchasesCaption(summary.purchaseCount)}
            </div>
          </div>
        </Card>

        <Card className={cn(CARD_CLASS, summary.status === "open" && "border-amber-200 bg-amber-50/60")}>
          <div className="p-4">
            <div
              className={cn(
                "text-xs font-semibold",
                summary.status === "open" ? "text-amber-800" : "text-muted-fg"
              )}
            >
              {credit.outstandingCredit}
            </div>
            <div
              className={cn(
                "mt-1 break-words text-xl font-bold tabular-nums",
                summary.status === "open" ? "text-amber-900" : "text-heading"
              )}
            >
              {money(summary.outstanding)}
            </div>
            <div className={cn("mt-1 text-[11px]", summary.status === "open" ? "text-amber-800" : "text-muted-fg")}>
              {outstandingCaption}
            </div>
          </div>
        </Card>

        <Card className={CARD_CLASS}>
          <div className="p-4">
            <div className="text-xs font-semibold text-muted-fg">{credit.paidToDate}</div>
            <div className="mt-1 break-words text-xl font-bold text-heading tabular-nums">
              {money(summary.paidTotal)}
            </div>
            <div className="mt-1 text-[11px] text-muted-fg">
              {credit.paidToDateCaption(summary.paymentCount)}
            </div>
          </div>
        </Card>

        <Card className={CARD_CLASS}>
          <div className="p-4">
            <div className="text-xs font-semibold text-muted-fg">{credit.lastPurchase}</div>
            <div className="mt-1 text-xl font-bold text-heading tabular-nums">
              {summary.lastPurchaseAt ? formatRiyadhDate(summary.lastPurchaseAt) : "—"}
            </div>
            <div className="mt-1 text-[11px] text-muted-fg">
              {summary.lastPurchaseAt && summary.lastPurchaseNumber !== null
                ? credit.lastPurchaseCaption(summary.lastPurchaseNumber)
                : credit.noPurchasesYet}
            </div>
          </div>
        </Card>
      </div>

      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <Card className={CARD_CLASS}>
            <div className="border-b border-border-subtle px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-heading">{credit.receiptsTitle}</h2>
                {receiptsLoading && (
                  <Loader2Icon className="size-4 animate-spin text-muted-fg" aria-hidden />
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-fg">{credit.receiptsCaption}</p>
            </div>

            {receiptsError ? (
              <LoadErrorBlock
                message={receiptsError}
                retryLabel={credit.retry}
                onRetry={() => void loadReceipts(receipts.page)}
              />
            ) : receipts.receipts.length === 0 ? (
              <div className="px-4 py-12 text-center text-sm text-muted-fg">{credit.noReceipts}</div>
            ) : (
              <div
                aria-busy={receiptsLoading}
                className={cn(receiptsLoading && "pointer-events-none opacity-60")}
              >
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{credit.receiptNumber}</TableHead>
                        <TableHead>{credit.supplierReceiptNumber}</TableHead>
                        <TableHead>{credit.date}</TableHead>
                        <TableHead>{credit.items}</TableHead>
                        <TableHead className="text-end">{credit.total}</TableHead>
                        <TableHead className="text-end">{dict.common.actions}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {receipts.receipts.map((receipt: SupplierReceiptRow) => (
                        <TableRow
                          key={receipt.id}
                          onClick={() => setDetailReceiptId(receipt.id)}
                          className="cursor-pointer transition-colors hover:bg-muted/50"
                        >
                          <TableCell className="font-mono text-xs">#{receipt.number}</TableCell>
                          <TableCell className="text-xs text-body">
                            {receipt.supplierReceiptNumber ?? "—"}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {formatRiyadhDate(receipt.purchaseDate)}
                          </TableCell>
                          <TableCell className="text-muted-fg">
                            {credit.itemsCount(receipt.itemCount)}
                          </TableCell>
                          <TableCell className="text-end">
                            <div className="flex flex-col items-end gap-1">
                              <div className="flex items-center justify-end gap-2">
                                <span className="font-semibold text-heading tabular-nums">
                                  {money(receipt.grandTotal)}
                                </span>
                                {paymentBadge(receipt.paymentMethod)}
                              </div>
                              {receipt.creditRemaining !== null && (
                                <span
                                  className={cn(
                                    "text-[11px] font-medium tabular-nums",
                                    hasOpenAmount(receipt.creditRemaining)
                                      ? "text-amber-700"
                                      : "text-emerald-700"
                                  )}
                                >
                                  {hasOpenAmount(receipt.creditRemaining)
                                    ? credit.remainingOnReceipt(receipt.creditRemaining)
                                    : credit.paidOnReceipt(receipt.creditPaid ?? receipt.grandTotal)}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-end" onClick={(event) => event.stopPropagation()}>
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setDetailReceiptId(receipt.id)}
                              >
                                <EyeIcon className="size-3.5" aria-hidden />
                                {credit.openReceipt}
                              </Button>
                              {canManageCatalog && (
                                <Button asChild variant="outline" size="sm">
                                  <Link href={`/suppliers/receipts/${receipt.id}/edit`}>
                                    {credit.editReceipt}
                                  </Link>
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <ul className="divide-y divide-border-subtle md:hidden">
                  {receipts.receipts.map((receipt: SupplierReceiptRow) => (
                    <li key={receipt.id}>
                      <button
                        type="button"
                        onClick={() => setDetailReceiptId(receipt.id)}
                        className="flex w-full items-start justify-between gap-3 p-4 text-start transition-colors hover:bg-muted/40 focus-visible:bg-muted/50 focus-visible:outline-none"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-heading">
                            <span className="font-mono text-xs text-muted-fg">#{receipt.number}</span>
                            <span>{formatRiyadhDate(receipt.purchaseDate)}</span>
                          </div>
                          {receipt.supplierReceiptNumber && (
                            <div className="mt-0.5 text-xs text-muted-fg">
                              {credit.supplierReceiptNumber}: {receipt.supplierReceiptNumber}
                            </div>
                          )}
                          <div className="mt-1 text-xs text-muted-fg">
                            {credit.itemsCount(receipt.itemCount)}
                          </div>
                          {receipt.creditRemaining !== null && (
                            <div
                              className={cn(
                                "mt-1 text-xs font-medium tabular-nums",
                                hasOpenAmount(receipt.creditRemaining)
                                  ? "text-amber-700"
                                  : "text-emerald-700"
                              )}
                            >
                              {hasOpenAmount(receipt.creditRemaining)
                                ? credit.remainingOnReceipt(receipt.creditRemaining)
                                : credit.paidOnReceipt(receipt.creditPaid ?? receipt.grandTotal)}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className="text-sm font-semibold text-heading tabular-nums">
                            {money(receipt.grandTotal)}
                          </span>
                          {paymentBadge(receipt.paymentMethod)}
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                            <EyeIcon className="size-3" aria-hidden />
                            {credit.openReceipt}
                          </span>
                        </div>
                      </button>
                      {canManageCatalog && (
                        <div className="px-4 pb-3">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/suppliers/receipts/${receipt.id}/edit`}>{credit.editReceipt}</Link>
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!receiptsError && (
              <PaginationFooter
                page={receipts.page}
                total={receipts.total}
                pageSize={receipts.pageSize}
                loading={receiptsLoading}
                onPage={(page) => void loadReceipts(page)}
              />
            )}
          </Card>

          <Card className={CARD_CLASS}>
            <div className="border-b border-border-subtle px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-heading">{credit.paymentsTitle}</h2>
                {paymentsLoading && (
                  <Loader2Icon className="size-4 animate-spin text-muted-fg" aria-hidden />
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-fg">{credit.paymentsCaption}</p>
            </div>

            {paymentsError ? (
              <LoadErrorBlock
                message={paymentsError}
                retryLabel={credit.retry}
                onRetry={() => void loadPayments(payments.page)}
              />
            ) : payments.payments.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-muted-fg">
                {paymentsLoading ? dict.common.loading : credit.noPaymentsYet}
              </div>
            ) : (
              <ul
                aria-busy={paymentsLoading}
                className={cn(
                  "divide-y divide-border-subtle",
                  paymentsLoading && "pointer-events-none opacity-60"
                )}
              >
                {payments.payments.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-emerald-700 tabular-nums">
                          −{money(payment.amount)}
                        </span>
                        {paymentBadge(payment.method)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-fg">
                        {formatRiyadhDateTime(payment.createdAt)}
                      </div>
                      {payment.allocations.length > 0 && (
                        <div className="mt-1 text-xs text-body">
                          {payment.allocations
                            .map((allocation) =>
                              credit.appliedTo(allocation.purchaseReceiptNumber, allocation.amount)
                            )
                            .join(" · ")}
                        </div>
                      )}
                      {payment.note && (
                        <div className="mt-1 break-words text-xs text-body" dir="auto">
                          {payment.note}
                        </div>
                      )}
                      <div className="mt-1 text-[11px] text-muted-fg tabular-nums">
                        {credit.remainingAfterPayment(payment.remainingAfter)}
                      </div>
                    </div>
                    <div className="shrink-0">
                      {payment.receipt ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openStoredReceipt(payment.id)}
                        >
                          <EyeIcon className="size-3.5" aria-hidden />
                          {credit.viewPaymentReceipt(payment.receipt.receiptNumber)}
                        </Button>
                      ) : (
                        <span className="text-[11px] text-muted-fg">{credit.noPaymentReceipt}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {!paymentsError && (
              <PaginationFooter
                page={payments.page}
                total={payments.total}
                pageSize={payments.pageSize}
                loading={paymentsLoading}
                onPage={(page) => void loadPayments(page)}
              />
            )}
          </Card>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-4 xl:w-[350px]">
          <Card className={CARD_CLASS}>
            <div className="flex items-start justify-between gap-2 border-b border-border-subtle px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-heading">{credit.creditBalanceTitle}</h2>
                <p className="mt-0.5 text-xs text-muted-fg">{credit.creditBalanceCaption}</p>
              </div>
              {creditStatusBadge(summary)}
            </div>
            <div className="space-y-4 p-4">
              <div>
                <div className="text-3xl font-bold text-heading tabular-nums">
                  {summary.outstanding}{" "}
                  <span className="text-sm font-semibold text-muted-fg">{credit.currency}</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={credit.creditBalanceTitle}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPercent}
                  className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      summary.status === "open" ? "bg-amber-500" : "bg-emerald-500"
                    )}
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] text-muted-fg tabular-nums">
                  <span>
                    {credit.creditPurchasesLabel}: {money(summary.creditPurchasesTotal)}
                  </span>
                  <span>
                    {credit.paidLabel}: {money(summary.paidTotal)}
                  </span>
                </div>
              </div>

              <p className="text-xs text-muted-fg">
                {summary.status === "none" ? credit.noCreditPurchasesHint : credit.oldestFirstHint}
              </p>

              {outstandingCents > 0 ? (
                <Button
                  type="button"
                  variant="primary"
                  className="w-full"
                  onClick={() => setPayOpen(true)}
                >
                  <PlusIcon className="size-4" aria-hidden />
                  {credit.recordPayment}
                </Button>
              ) : (
                <Button type="button" variant="outline" className="w-full" disabled>
                  {credit.noOutstandingCredit}
                </Button>
              )}
            </div>
          </Card>

          <Card className={CARD_CLASS}>
            <div className="border-b border-border-subtle px-4 py-3">
              <h2 className="text-sm font-semibold text-heading">{credit.creditActivityTitle}</h2>
              <p className="mt-0.5 text-xs text-muted-fg">{credit.creditActivityCaption}</p>
            </div>
            {timeline.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-muted-fg">
                {credit.noCreditActivity}
              </div>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {timeline.map((event) => (
                  <li key={event.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm">
                        {event.kind === "PURCHASE" ? (
                          <span className="font-medium text-heading">
                            {credit.activityPurchase(event.purchaseReceiptNumber)}
                          </span>
                        ) : (
                          <>
                            <span className="font-medium text-heading">{credit.activityPayment}</span>
                            {paymentBadge(event.method)}
                          </>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-fg">
                        {formatRiyadhDateTime(event.at)}
                      </div>
                      {event.kind === "PAYMENT" && (
                        <div className="mt-1 space-y-0.5 text-[11px] text-muted-fg">
                          {event.allocations.length > 0 && (
                            <div>
                              {event.allocations
                                .map((allocation) =>
                                  credit.appliedTo(allocation.purchaseReceiptNumber, allocation.amount)
                                )
                                .join(" · ")}
                            </div>
                          )}
                          {event.note && (
                            <div className="break-words" dir="auto">
                              {event.note}
                            </div>
                          )}
                          {event.receipt ? (
                            <button
                              type="button"
                              onClick={() => openStoredReceipt(event.paymentId)}
                              className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {credit.viewPaymentReceipt(event.receipt.receiptNumber)}
                            </button>
                          ) : (
                            <span>{credit.noPaymentReceipt}</span>
                          )}
                        </div>
                      )}
                      <div className="mt-1 text-[11px] text-muted-fg tabular-nums">
                        {credit.activityBalanceAfter(event.runningBalance)}
                      </div>
                    </div>
                    <div
                      className={cn(
                        "shrink-0 text-sm font-semibold tabular-nums",
                        event.kind === "PURCHASE" ? "text-amber-700" : "text-emerald-700"
                      )}
                    >
                      {event.kind === "PURCHASE" ? "+" : "−"}
                      {money(event.amount)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {editOpen && (
        <SupplierFormDialog
          open={editOpen}
          supplier={supplierForEdit}
          onOpenChange={setEditOpen}
          onSaved={handleSupplierSaved}
        />
      )}

      {payOpen && (
        <SupplierRecordCreditPaymentDialog
          supplier={{
            id: supplier.id,
            name: supplier.name,
            phone: supplier.phone,
          }}
          outstanding={summary.outstanding}
          onOpenChange={(open) => {
            if (!open) setPayOpen(false);
          }}
          onRecorded={handlePaymentRecorded}
          onBalanceStale={refreshAllData}
        />
      )}

      <SupplierCreditPaymentReceiptDialog
        paymentId={storedReceiptPaymentId}
        onOpenChange={(open) => {
          if (!open) setStoredReceiptPaymentId(null);
        }}
      />

      <PurchaseDetailModal
        purchaseReceiptId={detailReceiptId}
        onOpenChange={(open) => {
          if (!open) setDetailReceiptId(null);
        }}
      />
    </div>
  );
}
