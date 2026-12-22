"use client";

import { useEffect, useState } from "react";
import { Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/lib/i18n/language-provider";
import { formatHijriDate, formatRiyadhDateTime } from "@/lib/format-datetime";
import type { StoredSupplierCreditPaymentReceipt } from "@/lib/suppliers/credit-receipt";

function money(amount: string, currency: string) {
  return `${amount} ${currency}`;
}

function SupplierCreditPaymentReceiptPaper({ receipt }: { receipt: StoredSupplierCreditPaymentReceipt }) {
  const { dict, locale } = useLocale();
  const credit = dict.supplierCredit;
  const snapshot = receipt.snapshot;
  const methodLabel = snapshot.payment.method === "CASH" ? credit.methodCash : credit.methodBank;
  const businessTitle = snapshot.business.tradeNameAr ?? snapshot.business.tradeNameEn;

  return (
    <div
      id="print-target"
      dir={locale === "ar" ? "rtl" : "ltr"}
      className="mx-auto w-[80mm] max-w-full rounded-lg border border-black/15 bg-white p-4 font-sans text-sm text-black shadow-sm"
    >
      <div className="mb-4 text-center">
        <div className="text-lg font-bold">{businessTitle}</div>
        <div className="mt-1 text-xs">
          {snapshot.business.legalName} · {credit.vatId}: {snapshot.business.vatNumber}
        </div>
        {(snapshot.business.crNumber || snapshot.business.phone) && (
          <div className="mt-0.5 text-xs">
            {snapshot.business.crNumber && (
              <>
                {credit.crNumber}: {snapshot.business.crNumber}
              </>
            )}
            {snapshot.business.crNumber && snapshot.business.phone && " | "}
            {snapshot.business.phone && (
              <>
                {credit.mobile}: {snapshot.business.phone}
              </>
            )}
          </div>
        )}
        {snapshot.business.address && <div className="mt-0.5 text-xs">{snapshot.business.address}</div>}
      </div>

      <div className="mb-3 border-t border-b border-black py-2 text-xs">
        <div className="text-sm font-bold">{credit.paymentReceiptTitle}</div>
        <div className="mt-0.5 text-[11px]">{credit.paymentReceiptSubtitle}</div>
        <div className="mt-2 flex justify-between gap-3">
          <span>
            {credit.paymentReceiptNumber}: {receipt.receiptNumber}
          </span>
          <span>{formatRiyadhDateTime(snapshot.issuedAt)}</span>
        </div>
        <div className="mt-0.5 opacity-75">{formatHijriDate(snapshot.issuedAt)}</div>
      </div>

      <div className="mb-3 space-y-0.5 border-b border-black pb-2 text-xs">
        <div className="font-semibold">{snapshot.supplier.name}</div>
        {snapshot.supplier.vatId && (
          <div>
            {credit.vatId}: {snapshot.supplier.vatId}
          </div>
        )}
        {snapshot.supplier.crNumber && (
          <div>
            {credit.crNumber}: {snapshot.supplier.crNumber}
          </div>
        )}
        {snapshot.supplier.phone && (
          <div>
            {credit.mobile}: {snapshot.supplier.phone}
          </div>
        )}
        {snapshot.supplier.address && <div>{snapshot.supplier.address}</div>}
      </div>

      <table className="mb-3 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1 text-start font-semibold">{credit.paymentReceiptAllocations}</th>
            <th className="py-1 text-end font-semibold">{credit.amountLabel}</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.allocations.map((allocation) => (
            <tr key={allocation.purchaseReceiptId} className="border-b border-gray-300">
              <td className="py-1">#{allocation.purchaseReceiptNumber}</td>
              <td className="py-1 text-end">{money(allocation.amount, credit.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="space-y-1 border-b border-black pb-3 text-xs">
        <div className="flex justify-between gap-3 text-sm font-bold">
          <span>{credit.paymentReceiptAmountPaid}</span>
          <span>{money(snapshot.payment.amount, credit.currency)}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span>{credit.paymentReceiptMethod}</span>
          <span>{methodLabel}</span>
        </div>
        {snapshot.payment.note && (
          <div className="flex justify-between gap-3">
            <span className="shrink-0">{credit.paymentReceiptReference}</span>
            <span className="text-end break-words">{snapshot.payment.note}</span>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <span>{credit.paymentReceiptRemaining}</span>
          <span>{money(snapshot.totals.remainingAfter, credit.currency)}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span>{credit.paymentReceiptTotalPaid}</span>
          <span>{money(snapshot.totals.totalPaid, credit.currency)}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span>{credit.paymentReceiptCreditPurchases}</span>
          <span>{money(snapshot.totals.creditPurchases, credit.currency)}</span>
        </div>
      </div>

      <p className="mt-3 text-center text-[11px] leading-snug">{credit.paymentReceiptFooterNote}</p>
      <style>{`
        @media print {
          @page { size: 80mm auto; margin: 0; }
        }
      `}</style>
    </div>
  );
}

export function SupplierCreditPaymentReceiptDialog({
  paymentId,
  onOpenChange,
}: {
  paymentId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { dict } = useLocale();
  const credit = dict.supplierCredit;
  const [receipt, setReceipt] = useState<StoredSupplierCreditPaymentReceipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!paymentId) {
      setReceipt(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setReceipt(null);
    fetch(`/api/supplier-credit-payments/${encodeURIComponent(paymentId)}/receipt`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.receipt) throw new Error("Couldn't load receipt");
        if (!cancelled) setReceipt(body.receipt as StoredSupplierCreditPaymentReceipt);
      })
      .catch(() => {
        if (!cancelled) setError(credit.paymentReceiptLoadError);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [paymentId, reloadTick, credit.paymentReceiptLoadError]);

  const open = paymentId !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-[calc(100%-2rem)] flex-col overflow-hidden p-0 sm:max-w-md">
        <DialogHeader className="border-b border-border-subtle px-4 py-3 pe-12">
          <DialogTitle>{credit.paymentReceiptTitle}</DialogTitle>
          <p className="text-xs text-muted-fg">{credit.paymentReceiptSubtitle}</p>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-auto bg-[#F4F6F4] p-3 sm:p-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-20 text-sm text-muted-fg" role="status">
              <Loader2Icon className="size-6 animate-spin" />
              <span>{dict.common.loading}</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-6 text-center">
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
              <Button variant="outline" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
                {credit.retry}
              </Button>
            </div>
          ) : receipt ? (
            <SupplierCreditPaymentReceiptPaper receipt={receipt} />
          ) : null}
        </div>

        <DialogFooter className="m-0 rounded-none px-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {credit.close}
          </Button>
          <Button variant="primary" disabled={!receipt || loading} onClick={() => window.print()}>
            {credit.printReceipt}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
