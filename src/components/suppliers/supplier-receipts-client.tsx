"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon, EyeIcon, Loader2Icon, PencilIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PurchaseDetailModal } from "@/components/inventory/purchase-detail-modal";
import { useLocale } from "@/lib/i18n/language-provider";
import { formatRiyadhDate } from "@/lib/format-datetime";
import type { PurchasePaymentMethodValue } from "@/lib/suppliers/credit-types";
import type {
  SupplierReceiptListResult,
  SupplierReceiptListRow,
} from "@/lib/suppliers/receipts-list";
import { cn } from "@/lib/utils";

const PAYMENT_BADGE_CLASS: Record<PurchasePaymentMethodValue, string> = {
  CASH: "border-emerald-200 bg-emerald-50 text-emerald-700",
  BANK: "border-sky-200 bg-sky-50 text-sky-700",
  CREDIT: "border-amber-200 bg-amber-50 text-amber-700",
};

const CARD_CLASS =
  "gap-0 overflow-hidden border border-border-subtle py-0 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]";

const EMPTY: SupplierReceiptListResult = { receipts: [], total: 0, page: 1, pageSize: 20 };

export function SupplierReceiptsClient({
  initial,
  canManageCatalog,
}: {
  initial: SupplierReceiptListResult;
  canManageCatalog: boolean;
}) {
  const { dict } = useLocale();
  const receiptsDict = dict.supplierReceipts;
  const [data, setData] = useState<SupplierReceiptListResult>(initial);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef(0);
  const isFirstRun = useRef(true);

  function paymentLabel(method: PurchasePaymentMethodValue) {
    return method === "CASH"
      ? receiptsDict.paymentCash
      : method === "BANK"
        ? receiptsDict.paymentBank
        : receiptsDict.paymentCredit;
  }

  async function fetchPage(targetPage: number, query: string) {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(targetPage) });
      if (query.trim()) params.set("search", query.trim());
      const response = await fetch(`/api/purchase-receipts?${params.toString()}`);
      if (!response.ok) throw new Error("load failed");
      const body: SupplierReceiptListResult = await response.json();
      if (requestId !== requestRef.current) return;
      setData(body);
    } catch {
      if (requestId !== requestRef.current) return;
      setError(receiptsDict.loadError);
      setData({ ...EMPTY, pageSize: data.pageSize });
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void fetchPage(1, search);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const hasFilters = search.trim().length > 0;

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-heading">{receiptsDict.title}</h1>
          <p className="text-sm text-muted-fg">{receiptsDict.subtitle}</p>
        </div>
        {canManageCatalog && (
          <Button asChild variant="primary">
            <Link href="/suppliers/receipts/new">{receiptsDict.newButton}</Link>
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-96">
          <Input
            placeholder={receiptsDict.searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={receiptsDict.searchPlaceholder}
            className="w-full pe-9"
          />
          {loading && (
            <Loader2Icon
              className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-fg"
              aria-hidden
            />
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}

      <Card className={CARD_CLASS}>
        {data.total === 0 && !loading ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-fg">
              {hasFilters ? receiptsDict.noMatching : receiptsDict.noReceiptsYet}
            </p>
          </div>
        ) : loading && data.receipts.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-fg">{dict.common.loading}</div>
        ) : (
          <div aria-busy={loading} className={cn(loading && "pointer-events-none opacity-60")}>
            <div className="hidden overflow-x-auto md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{receiptsDict.columnNumber}</TableHead>
                    <TableHead>{receiptsDict.columnSupplierReceiptNumber}</TableHead>
                    <TableHead>{receiptsDict.columnSupplier}</TableHead>
                    <TableHead>{receiptsDict.columnVatId}</TableHead>
                    <TableHead>{receiptsDict.columnPurchaseDate}</TableHead>
                    <TableHead>{receiptsDict.columnCreated}</TableHead>
                    <TableHead>{receiptsDict.columnPayment}</TableHead>
                    <TableHead className="text-end">{receiptsDict.columnTotal}</TableHead>
                    <TableHead className="text-end">{dict.common.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.receipts.map((receipt: SupplierReceiptListRow) => (
                    <TableRow
                      key={receipt.id}
                      onClick={() => setDetailId(receipt.id)}
                      className="cursor-pointer transition-colors hover:bg-muted/50"
                    >
                      <TableCell className="font-mono text-xs">#{receipt.number}</TableCell>
                      <TableCell className="text-xs text-body">
                        {receipt.supplierReceiptNumber ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/suppliers/${receipt.supplierId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="rounded-sm font-medium text-heading hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {receipt.supplierName}
                        </Link>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{receipt.supplierVatId ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatRiyadhDate(receipt.purchaseDate)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-fg">
                        {formatRiyadhDate(receipt.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={PAYMENT_BADGE_CLASS[receipt.paymentMethod]}>
                          {paymentLabel(receipt.paymentMethod)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-end font-semibold text-heading tabular-nums">
                        {Number(receipt.grandTotal).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-end" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setDetailId(receipt.id)}
                          >
                            <EyeIcon className="size-3.5" aria-hidden />
                            {receiptsDict.view}
                          </Button>
                          {canManageCatalog && (
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/suppliers/receipts/${receipt.id}/edit`}>
                                <PencilIcon className="size-3.5" aria-hidden />
                                {receiptsDict.edit}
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
              {data.receipts.map((receipt: SupplierReceiptListRow) => (
                <li key={receipt.id} className="p-4">
                  <button
                    type="button"
                    onClick={() => setDetailId(receipt.id)}
                    className="flex w-full items-start justify-between gap-3 text-start"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-heading">
                        <span className="font-mono text-xs text-muted-fg">#{receipt.number}</span>
                        <span className="break-words">{receipt.supplierName}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-fg">
                        {receipt.supplierReceiptNumber && (
                          <span>
                            {receiptsDict.columnSupplierReceiptNumber}: {receipt.supplierReceiptNumber}
                          </span>
                        )}
                        {receipt.supplierVatId && <span className="font-mono">{receipt.supplierVatId}</span>}
                        <span>{formatRiyadhDate(receipt.purchaseDate)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="text-sm font-semibold text-heading tabular-nums">
                        {Number(receipt.grandTotal).toFixed(2)}
                      </span>
                      <Badge variant="outline" className={PAYMENT_BADGE_CLASS[receipt.paymentMethod]}>
                        {paymentLabel(receipt.paymentMethod)}
                      </Badge>
                    </div>
                  </button>
                  <div className="mt-3 flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setDetailId(receipt.id)}>
                      <EyeIcon className="size-3.5" aria-hidden />
                      {receiptsDict.view}
                    </Button>
                    {canManageCatalog && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/suppliers/receipts/${receipt.id}/edit`}>
                          <PencilIcon className="size-3.5" aria-hidden />
                          {receiptsDict.edit}
                        </Link>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {data.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-4 py-3 text-xs text-muted-fg">
            <span>{dict.common.totalMatches(data.total)}</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={data.page <= 1 || loading}
                onClick={() => void fetchPage(data.page - 1, search)}
              >
                <ChevronLeftIcon className="size-3.5 rtl:rotate-180" aria-hidden />
                {dict.common.previous}
              </Button>
              <span className="tabular-nums">{dict.common.pageOf(data.page, totalPages)}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={data.page >= totalPages || loading}
                onClick={() => void fetchPage(data.page + 1, search)}
              >
                {dict.common.next}
                <ChevronRightIcon className="size-3.5 rtl:rotate-180" aria-hidden />
              </Button>
            </div>
          </div>
        )}
      </Card>

      <PurchaseDetailModal
        purchaseReceiptId={detailId}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
      />
    </div>
  );
}
