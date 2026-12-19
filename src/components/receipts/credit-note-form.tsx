"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  Info,
  Landmark,
  Minus,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n/language-provider";
import { formatRiyadhDate, formatRiyadhDateTime } from "@/lib/format-datetime";
import {
  calculateDocumentTotals,
  calculateReturnLine,
  round3,
  type DocumentTotals,
} from "@/lib/receipts/calculate-totals";
import type { CreditableLine, CreditableLinesResult } from "@/lib/receipts/creditable-lines";
import { cn } from "@/lib/utils";
import { PrintModal } from "@/components/documents/print-modal";

type RefundMethod = "CASH" | "BANK_TRANSFER";

interface ReturnEntry {
  line: CreditableLine;
  quantity: number;
  restock: boolean;
  discount: number;
  lineSubtotal: number;
  lineVat: number;
  lineTotal: number;
}

const SECTION_LABEL = "mb-1.5 block text-[10.5px] font-bold uppercase tracking-wider text-muted-fg";
const CARD_CLASS =
  "rounded-xl border border-border-subtle bg-bg-card p-4 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] sm:p-5";

function parseQuantity(raw: string | undefined): number {
  if (!raw) return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? round3(value) : 0;
}

function formatQuantity(value: number): string {
  return String(round3(value));
}

function QuantityStepper({
  value,
  onChange,
  onDecrease,
  onIncrease,
  canDecrease,
  canIncrease,
  ariaLabel,
  decreaseLabel,
  increaseLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  onDecrease: () => void;
  onIncrease: () => void;
  canDecrease: boolean;
  canIncrease: boolean;
  ariaLabel: string;
  decreaseLabel: string;
  increaseLabel: string;
}) {
  return (
    <div className="inline-flex h-8 items-center rounded-lg border border-input bg-bg-card transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
      <button
        type="button"
        onClick={onDecrease}
        disabled={!canDecrease}
        aria-label={decreaseLabel}
        className="grid h-full w-8 place-items-center rounded-s-lg text-body transition-colors hover:bg-bg-app disabled:pointer-events-none disabled:opacity-35"
      >
        <Minus className="size-3.5" aria-hidden />
      </button>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
        placeholder="0"
        className="h-full w-12 border-x border-input bg-transparent text-center text-sm tabular-nums text-heading outline-none placeholder:text-muted-fg"
      />
      <button
        type="button"
        onClick={onIncrease}
        disabled={!canIncrease}
        aria-label={increaseLabel}
        className="grid h-full w-8 place-items-center rounded-e-lg text-body transition-colors hover:bg-bg-app disabled:pointer-events-none disabled:opacity-35"
      >
        <Plus className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

export function CreditNoteForm({ creditable }: { creditable: CreditableLinesResult }) {
  const { dict, locale } = useLocale();
  const router = useRouter();
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;
  const rootRef = useRef<HTMLDivElement>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const submittedCreditNoteRef = useRef(false);

  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(creditable.lines.map((line) => [line.id, true]))
  );
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<RefundMethod>("CASH");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [creditNoteModalId, setCreditNoteModalId] = useState<string | null>(null);

  useEffect(() => {
    const main = rootRef.current?.closest("main");
    if (main) main.scrollTo(0, 0);
    else window.scrollTo(0, 0);
  }, []);

  const refundableLines = useMemo(
    () => creditable.lines.filter((line) => line.remainingQuantity > 0),
    [creditable.lines]
  );
  const fullyReturnedLines = useMemo(
    () => creditable.lines.filter((line) => line.remainingQuantity <= 0),
    [creditable.lines]
  );

  const refundLines = useMemo<ReturnEntry[]>(() => {
    const result: ReturnEntry[] = [];
    for (const line of creditable.lines) {
      const quantity = parseQuantity(quantities[line.id]);
      if (quantity <= 0 || quantity > line.remainingQuantity) continue;
      const totals = calculateReturnLine({
        originalQuantity: line.quantity,
        unitPrice: line.unitPrice,
        discount: line.discount,
        vatRate: line.vatRate,
        originalLineSubtotal: line.originalLineSubtotal,
        originalLineVat: line.originalLineVat,
        originalLineTotal: line.originalLineTotal,
        creditedQuantity: line.creditedQuantity,
        creditedDiscount: line.creditedDiscount,
        creditedLineSubtotal: line.creditedLineSubtotal,
        creditedLineVat: line.creditedLineVat,
        creditedLineTotal: line.creditedLineTotal,
        quantity,
      });
      result.push({
        line,
        quantity,
        restock: restock[line.id] ?? true,
        ...totals,
      });
    }
    return result;
  }, [creditable.lines, quantities, restock]);

  const refundTotals: DocumentTotals = useMemo(
    () => calculateDocumentTotals(refundLines),
    [refundLines]
  );

  function unitLabel(unit: CreditableLine["unit"]) {
    switch (unit) {
      case "KG":
        return dict.products.units.kg;
      case "BOX":
        return dict.products.units.box;
      case "CARTON":
        return dict.products.units.carton;
      case "LITER":
        return dict.products.units.liter;
      case "DOZEN":
        return dict.products.units.dozen;
      default:
        return dict.products.units.piece;
    }
  }

  function methodLabel(value: RefundMethod) {
    return value === "CASH" ? dict.returns.methodCash : dict.returns.methodBank;
  }

  function amountText(value: number) {
    return `${value.toFixed(2)} ${dict.returns.currency}`;
  }

  function setQuantity(line: CreditableLine, value: string) {
    const normalized = value.replace(",", ".").replace(/[^\d.]/g, "");
    if (normalized.length > 8) return;
    if (normalized === "") {
      setQuantities((prev) => ({ ...prev, [line.id]: "" }));
      return;
    }
    if ((normalized.match(/\./g) ?? []).length > 1) return;
    if (normalized.endsWith(".")) {
      setQuantities((prev) => ({ ...prev, [line.id]: normalized }));
      return;
    }
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return;
    if (parsed > line.remainingQuantity) {
      setQuantities((prev) => ({
        ...prev,
        [line.id]: formatQuantity(line.remainingQuantity),
      }));
      return;
    }
    setQuantities((prev) => ({ ...prev, [line.id]: normalized }));
  }

  function adjustQuantity(line: CreditableLine, delta: number) {
    const current = parseQuantity(quantities[line.id]);
    const next = Math.min(line.remainingQuantity, Math.max(0, round3(current + delta)));
    setQuantities((prev) => ({ ...prev, [line.id]: next > 0 ? formatQuantity(next) : "" }));
  }

  function setQuantityToAll(line: CreditableLine) {
    setQuantities((prev) => ({
      ...prev,
      [line.id]: formatQuantity(line.remainingQuantity),
    }));
  }

  function toggleRestock(line: CreditableLine, checked: boolean) {
    setRestock((prev) => ({ ...prev, [line.id]: checked }));
  }

  function nextIdempotencyKey() {
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID();
    }
    return idempotencyKeyRef.current;
  }

  function renderLineMeta(line: CreditableLine) {
    return (
      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-fg">
        <span>
          {dict.returns.sold}{" "}
          <b className="font-semibold text-body">
            {formatQuantity(line.quantity)} {unitLabel(line.unit)}
          </b>
        </span>
        <span>
          {dict.returns.alreadyReturned}{" "}
          <b className="font-semibold text-body">{formatQuantity(line.creditedQuantity)}</b>
        </span>
        {line.remainingQuantity > 0 && (
          <span>
            {dict.returns.available}{" "}
            <b className="font-semibold text-body">{formatQuantity(line.remainingQuantity)}</b>
          </span>
        )}
        <span>
          {dict.returns.unitPrice}{" "}
          <b className="font-semibold text-body">
            {line.unitPrice.toFixed(2)} {dict.returns.currency}
          </b>
        </span>
      </div>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (refundableLines.length === 0) {
      setError(dict.creditNote.noRemainingLines);
      return;
    }
    for (const line of creditable.lines) {
      if (parseQuantity(quantities[line.id]) > line.remainingQuantity) {
        setError(dict.returns.errorQuantity);
        return;
      }
    }
    if (refundLines.length === 0) {
      setError(dict.returns.errorNoItems);
      return;
    }
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError(dict.returns.errorReason);
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/credit-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originalDocumentId: creditable.documentId,
          idempotencyKey: nextIdempotencyKey(),
          lines: refundLines.map(({ line, quantity, restock: shouldRestock }) => ({
            originalLineId: line.id,
            quantity,
            restock: shouldRestock,
          })),
          reason: trimmedReason,
          refund: {
            method,
            ...(method === "BANK_TRANSFER" && reference.trim()
              ? { reference: reference.trim() }
              : {}),
          },
          notes: notes.trim(),
        }),
      });
      let body: { id?: string; error?: string } | null = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        if (response.status === 409) {
          idempotencyKeyRef.current = null;
        }
        setError(body?.error ?? dict.common.somethingWentWrong);
        return;
      }
      if (!body?.id) {
        setError(dict.common.somethingWentWrong);
        return;
      }
      submittedCreditNoteRef.current = true;
      setCreditNoteModalId(body.id);
    } catch {
      // Keep the idempotency key so a retry after a network failure replays
      // safely instead of issuing a second credit note.
      setError(dict.common.somethingWentWrong);
    } finally {
      setSaving(false);
    }
  }

  if (refundableLines.length === 0) {
    return (
      <div ref={rootRef} className="mx-auto flex max-w-2xl flex-col items-start gap-3 p-4 sm:p-6">
        <h1 className="text-lg font-bold text-heading">
          {dict.returns.formTitle(creditable.documentNumber)}
        </h1>
        <p className="text-sm text-muted-fg">{dict.creditNote.noRemainingLines}</p>
        <Button variant="outline" asChild>
          <Link href="/receipts">
            <BackIcon className="size-4" aria-hidden />
            {dict.returns.backToReceiptHistory}
          </Link>
        </Button>
      </div>
    );
  }

  const reasonPresets = [
    dict.returns.reasonPresets.damaged,
    dict.returns.reasonPresets.wrongItem,
    dict.returns.reasonPresets.changedMind,
    dict.returns.reasonPresets.priceCorrection,
  ];
  const methodOptions: { value: RefundMethod; label: string; hint: string }[] = [
    { value: "CASH", label: dict.returns.methodCash, hint: dict.returns.methodCashHint },
    { value: "BANK_TRANSFER", label: dict.returns.methodBank, hint: dict.returns.methodBankHint },
  ];

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-6xl p-4 sm:p-6">
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-heading">
              {dict.returns.formTitle(creditable.documentNumber)}
            </h1>
            <p className="mt-0.5 text-xs text-muted-fg">
              {creditable.customer.name}
              {creditable.customer.vatId
                ? ` · ${dict.returns.vatId} ${creditable.customer.vatId}`
                : ""}{" "}
              · {formatRiyadhDate(creditable.createdAt)}
            </p>
          </div>
          <Button type="button" variant="ghost" size="sm" asChild>
            <Link href="/receipts">
              <BackIcon className="size-4" aria-hidden />
              {dict.returns.backToReceiptHistory}
            </Link>
          </Button>
        </div>

        {creditable.priorReturns.length > 0 && (
          <section className={CARD_CLASS}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-heading">{dict.returns.returnsOnReceipt}</h2>
              <span className="text-xs text-muted-fg">
                {dict.returns.remainingRefundable}:{" "}
                <b className="font-semibold tabular-nums text-body">
                  {amountText(creditable.remainingRefundable)}
                </b>
              </span>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {creditable.priorReturns.map((prior) => (
                <div
                  key={prior.id}
                  className="rounded-lg border border-border-subtle bg-bg-app p-3 text-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setCreditNoteModalId(prior.id)}
                        className="text-start font-semibold text-heading hover:underline"
                      >
                        {dict.inventory.creditNoteLabel(prior.number)}
                      </button>
                      <div className="mt-0.5 text-[11px] text-muted-fg">
                        {formatRiyadhDateTime(prior.createdAt)}
                      </div>
                      {prior.reason && (
                        <div className="mt-1 text-xs text-body">{prior.reason}</div>
                      )}
                    </div>
                    <div className="shrink-0 text-end tabular-nums">
                      <div className="font-semibold text-heading">{amountText(prior.grandTotal)}</div>
                      {prior.refund ? (
                        <>
                          <Badge variant="secondary" className="mt-1 text-[10px] font-semibold">
                            {methodLabel(prior.refund.method)}
                          </Badge>
                          {prior.refund.reference && (
                            <div className="mt-1 max-w-40 break-words text-[11px] text-muted-fg">
                              {dict.returns.reference}: {prior.refund.reference}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="mt-1 text-[11px] text-muted-fg">—</div>
                      )}
                    </div>
                  </div>
                  <ul className="mt-2 flex flex-col gap-0.5 text-xs text-body">
                    {prior.lines.map((line, index) => (
                      <li key={`${line.originalLineId}-${index}`} className="flex justify-between gap-2">
                        <span className="min-w-0 truncate">{line.productName}</span>
                        <span className="shrink-0 tabular-nums">
                          × {formatQuantity(line.quantity)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className={CARD_CLASS}>
          <div className="mb-3">
            <h2 className="text-sm font-bold text-heading">{dict.returns.itemsTitle}</h2>
            <p className="mt-0.5 text-xs text-muted-fg">{dict.returns.itemsHint}</p>
          </div>

          {/* Desktop table -- same hidden md:block / md:hidden split used by the
              other list screens. */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border-subtle text-xs text-muted-fg">
                  <th className="py-2 pe-3 text-start font-medium">{dict.returns.item}</th>
                  <th className="py-2 px-3 text-start font-medium">{dict.returns.returnQty}</th>
                  <th className="py-2 px-3 text-end font-medium">{dict.returns.refundAmount}</th>
                  <th className="py-2 ps-3 text-start font-medium">{dict.returns.restock}</th>
                </tr>
              </thead>
              <tbody>
                {refundableLines.map((line) => {
                  const refundEntry = refundLines.find((entry) => entry.line.id === line.id);
                  const rawQuantity = quantities[line.id] ?? "";
                  const currentQuantity = parseQuantity(rawQuantity);
                  const stepSize = line.unit === "KG" ? 0.5 : 1;
                  return (
                    <tr key={line.id} className="border-b border-border-subtle align-top last:border-0">
                      <td className="py-3 pe-3">
                        <div className="font-medium text-heading">{line.productName}</div>
                        {renderLineMeta(line)}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <QuantityStepper
                            value={rawQuantity}
                            onChange={(value) => setQuantity(line, value)}
                            onDecrease={() => adjustQuantity(line, -stepSize)}
                            onIncrease={() => adjustQuantity(line, stepSize)}
                            canDecrease={currentQuantity > 0}
                            canIncrease={currentQuantity < line.remainingQuantity}
                            ariaLabel={`${dict.returns.returnQty}: ${line.productName}`}
                            decreaseLabel={dict.returns.decreaseQty}
                            increaseLabel={dict.returns.increaseQty}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => setQuantityToAll(line)}
                          >
                            {dict.returns.returnAll}
                          </Button>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-end tabular-nums">
                        {refundEntry ? (
                          <>
                            <span className="font-semibold text-heading">
                              {refundEntry.lineTotal.toFixed(2)}
                            </span>
                            <span className="ms-1 text-[11px] text-muted-fg">
                              {dict.returns.currency}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-fg">—</span>
                        )}
                      </td>
                      <td className="py-3 ps-3">
                        <Checkbox
                          checked={restock[line.id] ?? true}
                          onCheckedChange={(checked) => toggleRestock(line, checked === true)}
                          disabled={!refundEntry}
                          aria-label={`${dict.returns.restock}: ${line.productName}`}
                        />
                      </td>
                    </tr>
                  );
                })}
                {fullyReturnedLines.map((line) => (
                  <tr key={line.id} className="border-b border-border-subtle align-top last:border-0">
                    <td className="py-3 pe-3">
                      <div className="font-medium text-muted-fg">{line.productName}</div>
                      {renderLineMeta(line)}
                    </td>
                    <td className="py-3 px-3">
                      <Badge variant="secondary" className="text-[10px] font-semibold">
                        {dict.returns.fullyReturned}
                      </Badge>
                    </td>
                    <td className="py-3 px-3 text-end text-muted-fg">—</td>
                    <td className="py-3 ps-3 text-muted-fg">—</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="flex flex-col gap-3 md:hidden">
            {refundableLines.map((line) => {
              const refundEntry = refundLines.find((entry) => entry.line.id === line.id);
              const rawQuantity = quantities[line.id] ?? "";
              const currentQuantity = parseQuantity(rawQuantity);
              const stepSize = line.unit === "KG" ? 0.5 : 1;
              return (
                <div
                  key={line.id}
                  className="rounded-lg border border-border-subtle bg-bg-app p-3 text-sm"
                >
                  <div className="font-medium text-heading">{line.productName}</div>
                  {renderLineMeta(line)}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="me-1 text-xs font-medium text-body">
                        {dict.returns.returnQty}
                      </span>
                      <QuantityStepper
                        value={rawQuantity}
                        onChange={(value) => setQuantity(line, value)}
                        onDecrease={() => adjustQuantity(line, -stepSize)}
                        onIncrease={() => adjustQuantity(line, stepSize)}
                        canDecrease={currentQuantity > 0}
                        canIncrease={currentQuantity < line.remainingQuantity}
                        ariaLabel={`${dict.returns.returnQty}: ${line.productName}`}
                        decreaseLabel={dict.returns.decreaseQty}
                        increaseLabel={dict.returns.increaseQty}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setQuantityToAll(line)}
                      >
                        {dict.returns.returnAll}
                      </Button>
                    </div>
                    {refundEntry && (
                      <span className="text-sm font-semibold tabular-nums text-heading">
                        {refundEntry.lineTotal.toFixed(2)}{" "}
                        <span className="text-[11px] font-medium text-muted-fg">
                          {dict.returns.currency}
                        </span>
                      </span>
                    )}
                  </div>
                  <label
                    className={cn(
                      "mt-3 flex items-center gap-2 text-xs text-body",
                      !refundEntry && "opacity-50"
                    )}
                  >
                    <Checkbox
                      checked={restock[line.id] ?? true}
                      onCheckedChange={(checked) => toggleRestock(line, checked === true)}
                      disabled={!refundEntry}
                    />
                    <span>{dict.returns.restock}</span>
                  </label>
                </div>
              );
            })}
            {fullyReturnedLines.map((line) => (
              <div
                key={line.id}
                className="rounded-lg border border-border-subtle bg-bg-app p-3 text-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-muted-fg">{line.productName}</div>
                  <Badge variant="secondary" className="shrink-0 text-[10px] font-semibold">
                    {dict.returns.fullyReturned}
                  </Badge>
                </div>
                {renderLineMeta(line)}
              </div>
            ))}
          </div>

          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted-fg">
            <Info className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
            <span>{dict.returns.restockHint}</span>
          </p>
        </section>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <section className={CARD_CLASS}>
              <Label htmlFor="return-reason" className={SECTION_LABEL}>
                {dict.returns.reasonTitle}
              </Label>
              <div className="flex flex-wrap gap-2">
                {reasonPresets.map((preset) => {
                  const active = reason.trim() === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setReason((prev) => (prev.trim() === preset ? "" : preset))
                      }
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border-subtle bg-bg-app text-body hover:border-primary/40 hover:bg-primary/5"
                      )}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <Input
                id="return-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={dict.returns.reasonPlaceholder}
                maxLength={200}
                aria-required="true"
                className="mt-2.5 bg-bg-card"
              />
            </section>

            <section className={CARD_CLASS}>
              <h2 className="text-sm font-bold text-heading">{dict.returns.refundMethodTitle}</h2>
              <div
                role="group"
                aria-label={dict.returns.refundMethodTitle}
                className="mt-2.5 grid gap-3 sm:grid-cols-2"
              >
                {methodOptions.map((option) => {
                  const Icon = option.value === "CASH" ? Banknote : Landmark;
                  const active = method === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMethod(option.value)}
                      className={cn(
                        "flex items-start gap-3 rounded-xl border p-3 text-start transition-all",
                        active
                          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                          : "border-border-subtle bg-bg-app hover:border-primary/40"
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-lg",
                          active
                            ? "bg-primary text-primary-foreground"
                            : "border border-border-subtle bg-bg-card text-body"
                        )}
                      >
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-sm font-semibold text-heading">
                          {option.label}
                          {active && <Check className="size-3.5 text-primary" aria-hidden />}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-fg">
                          {option.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {method === "BANK_TRANSFER" && (
                <div className="mt-3">
                  <Label htmlFor="bank-reference" className={SECTION_LABEL}>
                    {dict.returns.bankReference}
                  </Label>
                  <Input
                    id="bank-reference"
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    maxLength={120}
                    placeholder={dict.returns.bankReferencePlaceholder}
                    className="bg-bg-card"
                  />
                  <p className="mt-1.5 text-[11px] text-muted-fg">
                    {dict.returns.bankReferenceHint}
                  </p>
                </div>
              )}
            </section>

            <section className={CARD_CLASS}>
              <Label htmlFor="return-notes" className={SECTION_LABEL}>
                {dict.returns.notesTitle}
              </Label>
              <textarea
                id="return-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={2}
                maxLength={300}
                placeholder={dict.returns.notesPlaceholder}
                className="w-full rounded-lg border border-input bg-bg-card px-2.5 py-2 text-base outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
              />
            </section>
          </div>

          <aside className="h-fit lg:sticky lg:top-4">
            <section className={CARD_CLASS}>
              <h2 className="text-sm font-bold text-heading">{dict.returns.summaryTitle}</h2>
              <dl className="mt-3 flex flex-col gap-1.5 text-sm text-body">
                <div className="flex justify-between gap-3">
                  <dt>{dict.returns.subtotal}</dt>
                  <dd className="tabular-nums">{refundTotals.subtotal.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{dict.returns.totalVat}</dt>
                  <dd className="tabular-nums">{refundTotals.vatTotal.toFixed(2)}</dd>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-border-subtle pt-2 text-heading">
                  <dt className="text-sm font-semibold">{dict.returns.refundTotal}</dt>
                  <dd className="text-xl font-bold tabular-nums">
                    {refundTotals.grandTotal.toFixed(2)}{" "}
                    <span className="text-xs font-medium text-muted-fg">
                      {dict.returns.currency}
                    </span>
                  </dd>
                </div>
              </dl>
              {error && (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700"
                >
                  {error}
                </p>
              )}
              <Button
                type="submit"
                variant="primary"
                disabled={saving}
                className="mt-4 h-10 w-full text-sm font-semibold"
              >
                {saving
                  ? dict.common.savingEllipsis
                  : dict.returns.submitRefund(refundTotals.grandTotal.toFixed(2))}
              </Button>
              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-fg">
                <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />
                <span>{dict.returns.refundNote}</span>
              </p>
            </section>
          </aside>
        </div>
      </form>

      <PrintModal
        kind="credit-note"
        documentId={creditNoteModalId}
        onOpenChange={(open) => {
          if (open) return;
          setCreditNoteModalId(null);
          if (submittedCreditNoteRef.current) {
            submittedCreditNoteRef.current = false;
            router.push("/receipts");
          }
        }}
      />
    </div>
  );
}
