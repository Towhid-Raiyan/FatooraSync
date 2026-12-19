"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PrintModal } from "@/components/documents/print-modal";
import { useLocale } from "@/lib/i18n/language-provider";
import { formatRiyadhDate } from "@/lib/format-datetime";
import { PAGE_SIZE } from "@/lib/receipts/constants";
import type { CreditNotesListResult, ReturnListRow } from "@/lib/receipts/returns";

const EMPTY: CreditNotesListResult = { returns: [], total: 0, page: 1, pageSize: PAGE_SIZE };

export function ReturnsClient({ initial }: { initial: CreditNotesListResult }) {
  const { dict, locale } = useLocale();
  const [data, setData] = useState<CreditNotesListResult>(initial);
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptModalId, setReceiptModalId] = useState<string | null>(null);
  const [creditNoteModalId, setCreditNoteModalId] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isFirstRun = useRef(true);

  async function fetchPage(targetPage: number) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(targetPage) });
      if (search.trim()) params.set("search", search.trim());
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      const response = await fetch(`/api/credit-notes?${params.toString()}`);
      if (!response.ok) {
        setError(dict.returns.ledger.loadError);
        setData({ ...EMPTY, pageSize: data.pageSize });
        return;
      }
      const body: CreditNotesListResult = await response.json();
      setData(body);
    } catch {
      setError(dict.returns.ledger.loadError);
      setData({ ...EMPTY, pageSize: data.pageSize });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
      fetchPage(1);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, dateFrom, dateTo]);

  function goToPage(targetPage: number) {
    setPage(targetPage);
    fetchPage(targetPage);
  }

  function methodLabel(row: ReturnListRow) {
    if (!row.refund) return "—";
    return row.refund.method === "CASH" ? dict.returns.methodCash : dict.returns.methodBank;
  }

  function itemsSummary(row: ReturnListRow) {
    return row.lines
      .map((line) => `${line.productName} × ${Number(line.quantity)}`)
      .join(locale === "ar" ? "، " : ", ");
  }

  const hasFilters = Boolean(search.trim() || dateFrom || dateTo);
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-bold text-heading">{dict.returns.ledger.title}</h1>
        <p className="mt-0.5 text-xs text-muted-fg">{dict.returns.ledger.subtitle}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder={dict.returns.ledger.searchPlaceholder}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full sm:w-80"
        />
        <Input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="w-[calc(50%-1.25rem)] sm:w-40"
        />
        <span className="text-sm text-muted-fg">{dict.common.to}</span>
        <Input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="w-[calc(50%-1.25rem)] sm:w-40"
        />
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}

      <Card className="border border-border-subtle shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]">
        {data.total === 0 && !loading ? (
          <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
            {hasFilters ? (
              <p className="text-sm text-muted-fg">{dict.returns.ledger.noMatching}</p>
            ) : (
              <>
                <p className="text-sm font-semibold text-heading">{dict.returns.ledger.noReturnsYet}</p>
                <p className="max-w-md text-xs leading-relaxed text-muted-fg">
                  {dict.returns.ledger.noReturnsHint}
                </p>
                <Button variant="primary" size="sm" asChild>
                  <Link href="/receipts">{dict.returns.ledger.goToReceiptHistory}</Link>
                </Button>
              </>
            )}
          </div>
        ) : loading ? (
          <div className="py-10 text-center text-sm text-muted-fg">{dict.common.loading}</div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{dict.returns.ledger.creditNote}</TableHead>
                    <TableHead>{dict.returns.ledger.date}</TableHead>
                    <TableHead>{dict.returns.ledger.originalReceipt}</TableHead>
                    <TableHead>{dict.returns.ledger.items}</TableHead>
                    <TableHead>{dict.returns.ledger.refund}</TableHead>
                    <TableHead className="text-right">{dict.returns.ledger.amount}</TableHead>
                    <TableHead>{dict.returns.ledger.issuedBy}</TableHead>
                    <TableHead className="text-right">{dict.common.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.returns.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">
                        <button
                          type="button"
                          onClick={() => setCreditNoteModalId(row.id)}
                          className="font-semibold text-heading hover:underline"
                        >
                          #{row.number}
                        </button>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatRiyadhDate(row.createdAt)}
                      </TableCell>
                      <TableCell>
                        {row.originalReceipt ? (
                          <button
                            type="button"
                            onClick={() => setReceiptModalId(row.originalReceipt!.id)}
                            className="text-start hover:underline"
                          >
                            <div className="font-medium text-heading">
                              #{row.originalReceipt.number} · {row.originalReceipt.customerName}
                            </div>
                            {row.originalReceipt.customerVatId && (
                              <div className="text-xs text-muted-fg">
                                {row.originalReceipt.customerVatId}
                              </div>
                            )}
                          </button>
                        ) : (
                          <span className="text-muted-fg">—</span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-56 text-xs text-body">
                        <div className="truncate" title={itemsSummary(row)}>
                          {itemsSummary(row) || "—"}
                        </div>
                      </TableCell>
                      <TableCell>
                        {row.refund ? (
                          <div>
                            <Badge variant="secondary" className="text-[10px] font-semibold">
                              {methodLabel(row)}
                            </Badge>
                            {row.refund.reference && (
                              <div className="mt-1 max-w-40 break-words text-[11px] text-muted-fg">
                                {row.refund.reference}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-fg">—</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums text-heading">
                        {Number(row.grandTotal).toFixed(2)} {dict.returns.currency}
                      </TableCell>
                      <TableCell className="max-w-40 truncate text-xs text-body">
                        {row.issuedByEmail ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setCreditNoteModalId(row.id)}
                        >
                          {dict.returns.ledger.openPrint}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <ul className="divide-y divide-border-subtle md:hidden">
              {data.returns.map((row) => (
                <li key={row.id} className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setCreditNoteModalId(row.id)}
                        className="font-mono text-sm font-semibold text-heading hover:underline"
                      >
                        #{row.number}
                      </button>
                      <div className="mt-0.5 text-[11px] text-muted-fg">
                        {formatRiyadhDate(row.createdAt)}
                      </div>
                    </div>
                    <div className="shrink-0 text-end font-semibold tabular-nums text-heading">
                      {Number(row.grandTotal).toFixed(2)} {dict.returns.currency}
                    </div>
                  </div>

                  {row.originalReceipt && (
                    <button
                      type="button"
                      onClick={() => setReceiptModalId(row.originalReceipt!.id)}
                      className="text-start text-xs text-body hover:underline"
                    >
                      <span className="text-muted-fg">{dict.returns.originalReceipt}: </span>
                      <span className="font-medium text-heading">
                        #{row.originalReceipt.number} · {row.originalReceipt.customerName}
                      </span>
                      {row.originalReceipt.customerVatId && (
                        <span className="mt-0.5 block text-[11px] text-muted-fg">
                          {dict.returns.vatId} {row.originalReceipt.customerVatId}
                        </span>
                      )}
                    </button>
                  )}

                  <div className="text-xs text-body">{itemsSummary(row) || "—"}</div>

                  <div className="text-[11px] text-muted-fg">
                    {dict.returns.ledger.issuedBy}: {row.issuedByEmail ?? "—"}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {row.refund ? (
                        <>
                          <Badge variant="secondary" className="text-[10px] font-semibold">
                            {methodLabel(row)}
                          </Badge>
                          {row.refund.reference && (
                            <span className="break-all text-[11px] text-muted-fg">
                              {row.refund.reference}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-muted-fg">—</span>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCreditNoteModalId(row.id)}
                    >
                      {dict.returns.ledger.openPrint}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {data.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-fg">
          <span>{dict.common.totalMatches(data.total)}</span>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => goToPage(page - 1)}
            >
              {dict.common.previous}
            </Button>
            <span>{dict.common.pageOf(page, totalPages)}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages || loading}
              onClick={() => goToPage(page + 1)}
            >
              {dict.common.next}
            </Button>
          </div>
        </div>
      )}

      <PrintModal
        kind="receipt"
        documentId={receiptModalId}
        onOpenChange={(open) => !open && setReceiptModalId(null)}
      />
      <PrintModal
        kind="credit-note"
        documentId={creditNoteModalId}
        onOpenChange={(open) => !open && setCreditNoteModalId(null)}
      />
    </div>
  );
}
