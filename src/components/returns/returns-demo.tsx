"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  ChevronRight,
  Info,
  Landmark,
  Minus,
  PackageCheck,
  PackageX,
  Plus,
  QrCode,
  ReceiptText,
  RotateCcw,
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
  calculateCreditNoteLine,
  calculateDocumentTotals,
  calculateLine,
  round3,
  type CreditNoteLineTotals,
  type DocumentTotals,
} from "@/lib/receipts/calculate-totals";
import { cn } from "@/lib/utils";

export interface ReturnsDemoTenant {
  legalName: string;
  tradeNameEn: string;
  tradeNameAr: string | null;
  vatNumber: string;
}

type DemoUnit = "PIECE" | "KG";
type RefundMethod = "CASH" | "BANK_TRANSFER";
type DemoStep = "receipt" | "return" | "done";

interface DemoLine {
  id: string;
  productName: string;
  unit: DemoUnit;
  quantity: number;
  unitPrice: number;
  discount: number;
  vatRate: number;
  creditedQuantity: number;
}

interface DemoPriorReturn {
  id: string;
  number: number;
  createdAt: string;
  method: RefundMethod;
  lines: { lineId: string; quantity: number }[];
}

interface SubmittedLine extends CreditNoteLineTotals {
  line: DemoLine;
  quantity: number;
  restock: boolean;
}

interface SubmittedReturn {
  lines: SubmittedLine[];
  totals: DocumentTotals;
  reason: string;
  method: RefundMethod;
  reference: string;
  notes: string;
  creditNoteNumber: number;
  createdAt: string;
}

// Fixed sample data for the interactive preview. Shapes mirror what the real
// creditable-lines API returns (original quantity, already-credited quantity,
// unit price, proportional discount, VAT rate) so the numbers shown here follow
// the same calculateCreditNoteLine() math the server will use.
const RECEIPT = {
  number: 1042,
  createdAt: "2026-12-14T10:32:00.000Z",
  customerName: "Noor Trading Est.",
  customerVatId: "310123456700003",
  lines: [
    {
      id: "milk",
      productName: "Almarai Fresh Milk 1L",
      unit: "PIECE",
      quantity: 6,
      unitPrice: 7,
      discount: 0,
      vatRate: 15,
      creditedQuantity: 0,
    },
    {
      id: "tea",
      productName: "Lipton Yellow Label Tea 100 Bags",
      unit: "PIECE",
      quantity: 4,
      unitPrice: 22.5,
      discount: 10,
      vatRate: 15,
      creditedQuantity: 1,
    },
    {
      id: "chicken",
      productName: "Sadia Chicken Breast (fresh)",
      unit: "KG",
      quantity: 2.5,
      unitPrice: 24,
      discount: 0,
      vatRate: 15,
      creditedQuantity: 0,
    },
    {
      id: "coffee",
      productName: "Nescafé Classic 200g",
      unit: "PIECE",
      quantity: 1,
      unitPrice: 32,
      discount: 0,
      vatRate: 15,
      creditedQuantity: 1,
    },
  ] satisfies DemoLine[],
  priorReturns: [
    {
      id: "cn-7",
      number: 7,
      createdAt: "2026-12-15T14:10:00.000Z",
      method: "CASH",
      lines: [{ lineId: "tea", quantity: 1 }],
    },
  ] satisfies DemoPriorReturn[],
} as const;

const NEXT_CREDIT_NOTE_NUMBER = 8;

const SECTION_LABEL = "mb-1.5 block text-[10.5px] font-bold uppercase tracking-wider text-muted-fg";
const CARD_CLASS =
  "rounded-xl border border-border-subtle bg-bg-card p-4 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] sm:p-5";

function lineRemaining(line: DemoLine): number {
  return Math.max(0, round3(line.quantity - line.creditedQuantity));
}

function parseQuantity(raw: string | undefined): number {
  if (!raw) return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? round3(value) : 0;
}

function formatQuantity(value: number): string {
  return String(round3(value));
}

function creditLineFor(line: DemoLine, quantity: number): CreditNoteLineTotals {
  return calculateCreditNoteLine({
    unitPrice: line.unitPrice,
    vatRate: line.vatRate,
    originalQuantity: line.quantity,
    originalDiscount: line.discount,
    creditedQuantity: quantity,
  });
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

export function ReturnsDemo({ tenant }: { tenant: ReturnsDemoTenant }) {
  const { dict, locale } = useLocale();
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  const [step, setStep] = useState<DemoStep>("receipt");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(RECEIPT.lines.map((line) => [line.id, true]))
  );
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<RefundMethod>("CASH");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedReturn | null>(null);

  // Each step is a fresh screen (the form can be much taller than the
  // viewport), so jump back to the top instead of landing mid-page when the
  // user advances or goes back. The app shell scrolls inside <main>, not the
  // window, so reset whichever container actually scrolls.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const main = rootRef.current?.closest("main");
    if (main) main.scrollTo(0, 0);
    else window.scrollTo(0, 0);
  }, [step]);

  const receiptLines = useMemo(
    () =>
      RECEIPT.lines.map((line) => ({
        line,
        totals: calculateLine({
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          vatRate: line.vatRate,
          discount: line.discount,
        }),
      })),
    []
  );
  const receiptTotals = useMemo(
    () => calculateDocumentTotals(receiptLines.map((entry) => entry.totals)),
    [receiptLines]
  );

  const priorReturns = useMemo(
    () =>
      RECEIPT.priorReturns.map((prior) => {
        const priorLines = prior.lines.map((entry) => {
          const line = RECEIPT.lines.find((candidate) => candidate.id === entry.lineId)!;
          return { line, quantity: entry.quantity, ...creditLineFor(line, entry.quantity) };
        });
        return { ...prior, lines: priorLines, totals: calculateDocumentTotals(priorLines) };
      }),
    []
  );

  const remainingRefundable = round3(
    receiptTotals.grandTotal - priorReturns.reduce((sum, prior) => sum + prior.totals.grandTotal, 0)
  );

  const refundableLines = useMemo(
    () => RECEIPT.lines.filter((line) => lineRemaining(line) > 0),
    []
  );
  const fullyReturnedLines = useMemo(
    () => RECEIPT.lines.filter((line) => lineRemaining(line) <= 0),
    []
  );

  const refundLines = useMemo<SubmittedLine[]>(() => {
    const result: SubmittedLine[] = [];
    for (const line of RECEIPT.lines) {
      const quantity = parseQuantity(quantities[line.id]);
      if (quantity <= 0 || quantity > lineRemaining(line)) continue;
      result.push({
        line,
        quantity,
        restock: restock[line.id] ?? true,
        ...creditLineFor(line, quantity),
      });
    }
    return result;
  }, [quantities, restock]);

  const refundTotals = useMemo(() => calculateDocumentTotals(refundLines), [refundLines]);

  function unitLabel(unit: DemoUnit) {
    return unit === "KG" ? dict.products.units.kg : dict.products.units.piece;
  }

  function methodLabel(value: RefundMethod) {
    return value === "CASH" ? dict.returns.methodCash : dict.returns.methodBank;
  }

  function amountText(value: number) {
    return `${value.toFixed(2)} ${dict.returns.currency}`;
  }

  function setQuantity(line: DemoLine, value: string) {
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
    if (parsed > lineRemaining(line)) {
      setQuantities((prev) => ({ ...prev, [line.id]: formatQuantity(lineRemaining(line)) }));
      return;
    }
    setQuantities((prev) => ({ ...prev, [line.id]: normalized }));
  }

  function adjustQuantity(line: DemoLine, delta: number) {
    const current = parseQuantity(quantities[line.id]);
    const next = Math.min(lineRemaining(line), Math.max(0, round3(current + delta)));
    setQuantities((prev) => ({ ...prev, [line.id]: next > 0 ? formatQuantity(next) : "" }));
  }

  function setQuantityToAll(line: DemoLine) {
    setQuantities((prev) => ({ ...prev, [line.id]: formatQuantity(lineRemaining(line)) }));
  }

  function toggleRestock(line: DemoLine, checked: boolean) {
    setRestock((prev) => ({ ...prev, [line.id]: checked }));
  }

  function resetDemo() {
    setStep("receipt");
    setQuantities({});
    setRestock(Object.fromEntries(RECEIPT.lines.map((line) => [line.id, true])));
    setReason("");
    setMethod("CASH");
    setReference("");
    setNotes("");
    setError(null);
    setSubmitted(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (refundLines.length === 0) {
      setError(dict.returns.errorNoItems);
      return;
    }
    if (refundLines.some((entry) => entry.quantity > lineRemaining(entry.line))) {
      setError(dict.returns.errorQuantity);
      return;
    }
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError(dict.returns.errorReason);
      return;
    }

    setSubmitted({
      lines: refundLines,
      totals: refundTotals,
      reason: trimmedReason,
      method,
      reference: method === "BANK_TRANSFER" ? reference.trim() : "",
      notes: notes.trim(),
      creditNoteNumber: NEXT_CREDIT_NOTE_NUMBER,
      createdAt: new Date().toISOString(),
    });
    setStep("done");
  }

  const stepMeta: { key: DemoStep; label: string }[] = [
    { key: "receipt", label: dict.returns.steps.receipt },
    { key: "return", label: dict.returns.steps.return },
    { key: "done", label: dict.returns.steps.creditNote },
  ];
  const activeStepIndex = step === "receipt" ? 0 : step === "return" ? 1 : 2;

  function goToStep(target: DemoStep) {
    setError(null);
    if (target === "receipt") {
      if (step === "done") resetDemo();
      else setStep("receipt");
      return;
    }
    setStep(target);
  }

  function renderLineMeta(line: DemoLine) {
    const remaining = lineRemaining(line);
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
        {remaining > 0 && (
          <span>
            {dict.returns.available} <b className="font-semibold text-body">{formatQuantity(remaining)}</b>
          </span>
        )}
      </div>
    );
  }

  function renderSteps() {
    return (
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-xs">
        {stepMeta.map((item, index) => {
          const isCurrent = index === activeStepIndex;
          const isComplete = index < activeStepIndex;
          const clickable = index <= activeStepIndex && !isCurrent;
          return (
            <li key={item.key} className="flex items-center gap-1.5">
              {index > 0 && (
                <ChevronRight
                  className={cn(
                    "size-3.5 shrink-0",
                    locale === "ar" && "rotate-180",
                    index <= activeStepIndex ? "text-primary" : "text-border-subtle"
                  )}
                  aria-hidden
                />
              )}
              <button
                type="button"
                disabled={!clickable}
                onClick={() => goToStep(item.key)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-1 py-0.5 transition-colors",
                  clickable && "hover:bg-primary/5"
                )}
              >
                <span
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold",
                    isCurrent && "bg-primary text-primary-foreground",
                    isComplete && "bg-primary/10 text-primary",
                    !isCurrent && !isComplete && "border border-border-subtle bg-bg-card text-muted-fg"
                  )}
                >
                  {isComplete ? <Check className="size-3" aria-hidden /> : index + 1}
                </span>
                <span
                  className={cn(
                    isCurrent ? "font-bold text-heading" : isComplete ? "font-medium text-body" : "text-muted-fg"
                  )}
                >
                  {item.label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    );
  }

  function renderReceiptStep() {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        <section className={cn(CARD_CLASS, "lg:col-span-2")}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-heading">{dict.returns.receiptTitle(RECEIPT.number)}</h2>
              <p className="mt-0.5 text-xs text-muted-fg">{formatRiyadhDate(RECEIPT.createdAt)}</p>
            </div>
            <div className="text-end">
              <p className="text-sm font-semibold text-heading">{RECEIPT.customerName}</p>
              <p className="text-xs text-muted-fg">
                {dict.returns.vatId}: {RECEIPT.customerVatId}
              </p>
            </div>
          </div>

          <ul className="mt-4 divide-y divide-border-subtle border-y border-border-subtle text-sm">
            {receiptLines.map(({ line, totals }) => (
              <li key={line.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium text-heading">{line.productName}</div>
                  <div className="mt-0.5 text-xs text-muted-fg">
                    {formatQuantity(line.quantity)} {unitLabel(line.unit)} × {line.unitPrice.toFixed(2)}
                  </div>
                </div>
                <div className="shrink-0 text-end tabular-nums">
                  <div className="font-semibold text-heading">{totals.lineTotal.toFixed(2)}</div>
                  <div className="text-[11px] text-muted-fg">
                    {dict.returns.totalVat} {totals.lineVat.toFixed(2)}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <dl className="mt-3 ms-auto flex w-full max-w-xs flex-col gap-1 text-sm text-body">
            <div className="flex justify-between gap-4">
              <dt>{dict.returns.subtotal}</dt>
              <dd className="tabular-nums">{receiptTotals.subtotal.toFixed(2)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>{dict.returns.totalVat}</dt>
              <dd className="tabular-nums">{receiptTotals.vatTotal.toFixed(2)}</dd>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-4 border-t border-border-subtle pt-1.5 font-bold text-heading">
              <dt>{dict.returns.grandTotal}</dt>
              <dd className="tabular-nums">{amountText(receiptTotals.grandTotal)}</dd>
            </div>
          </dl>
        </section>

        <section className={cn(CARD_CLASS, "flex flex-col gap-4")}>
          <div>
            <h2 className="text-sm font-bold text-heading">{dict.returns.returnsOnReceipt}</h2>
            <div className="mt-3 flex flex-col gap-3">
              {priorReturns.map((prior) => (
                <div key={prior.id} className="rounded-lg border border-border-subtle bg-bg-app p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-heading">{dict.inventory.creditNoteLabel(prior.number)}</div>
                      <div className="mt-0.5 text-[11px] text-muted-fg">{formatRiyadhDate(prior.createdAt)}</div>
                    </div>
                    <div className="shrink-0 text-end tabular-nums">
                      <div className="font-semibold text-heading">{amountText(prior.totals.grandTotal)}</div>
                      <Badge variant="secondary" className="mt-1 text-[10px] font-semibold">
                        {methodLabel(prior.method)}
                      </Badge>
                    </div>
                  </div>
                  <ul className="mt-2 flex flex-col gap-0.5 text-xs text-body">
                    {prior.lines.map((entry) => (
                      <li key={entry.line.id} className="flex justify-between gap-2">
                        <span className="min-w-0 truncate">{entry.line.productName}</span>
                        <span className="shrink-0 tabular-nums">
                          {formatQuantity(entry.quantity)} × {entry.lineTotal.toFixed(2)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-auto flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 rounded-lg bg-bg-app px-3 py-2.5">
              <span className="text-xs text-body">{dict.returns.remainingRefundable}</span>
              <span className="text-sm font-bold tabular-nums text-heading">{amountText(remainingRefundable)}</span>
            </div>
            <Button
              type="button"
              variant="primary"
              className="h-10 w-full text-sm font-semibold"
              onClick={() => setStep("return")}
            >
              <RotateCcw className="size-4" aria-hidden />
              {dict.returns.startReturn}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  function renderReturnForm() {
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
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-heading">{dict.returns.formTitle(RECEIPT.number)}</h2>
            <p className="mt-0.5 text-xs text-muted-fg">
              {RECEIPT.customerName} · {dict.returns.vatId} {RECEIPT.customerVatId}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setError(null);
              setStep("receipt");
            }}
          >
            <BackIcon className="size-4" aria-hidden />
            {dict.returns.backToReceipt}
          </Button>
        </div>

        <section className={CARD_CLASS}>
          <div className="mb-3">
            <h3 className="text-sm font-bold text-heading">{dict.returns.itemsTitle}</h3>
            <p className="mt-0.5 text-xs text-muted-fg">{dict.returns.itemsHint}</p>
          </div>

          {/* Desktop table -- same hidden md:block / md:hidden split used by the
              existing credit-note form and the history screens. */}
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
                  const remaining = lineRemaining(line);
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
                            canIncrease={currentQuantity < remaining}
                            ariaLabel={`${dict.returns.returnQty}: ${line.productName}`}
                            decreaseLabel={dict.returns.decreaseQty}
                            increaseLabel={dict.returns.increaseQty}
                          />
                          <Button type="button" variant="ghost" size="xs" onClick={() => setQuantityToAll(line)}>
                            {dict.returns.returnAll}
                          </Button>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-end tabular-nums">
                        {refundEntry ? (
                          <>
                            <span className="font-semibold text-heading">{refundEntry.lineTotal.toFixed(2)}</span>
                            <span className="ms-1 text-[11px] text-muted-fg">{dict.returns.currency}</span>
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
              const remaining = lineRemaining(line);
              const refundEntry = refundLines.find((entry) => entry.line.id === line.id);
              const rawQuantity = quantities[line.id] ?? "";
              const currentQuantity = parseQuantity(rawQuantity);
              const stepSize = line.unit === "KG" ? 0.5 : 1;
              return (
                <div key={line.id} className="rounded-lg border border-border-subtle bg-bg-app p-3 text-sm">
                  <div className="font-medium text-heading">{line.productName}</div>
                  {renderLineMeta(line)}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="me-1 text-xs font-medium text-body">{dict.returns.returnQty}</span>
                      <QuantityStepper
                        value={rawQuantity}
                        onChange={(value) => setQuantity(line, value)}
                        onDecrease={() => adjustQuantity(line, -stepSize)}
                        onIncrease={() => adjustQuantity(line, stepSize)}
                        canDecrease={currentQuantity > 0}
                        canIncrease={currentQuantity < remaining}
                        ariaLabel={`${dict.returns.returnQty}: ${line.productName}`}
                        decreaseLabel={dict.returns.decreaseQty}
                        increaseLabel={dict.returns.increaseQty}
                      />
                      <Button type="button" variant="ghost" size="xs" onClick={() => setQuantityToAll(line)}>
                        {dict.returns.returnAll}
                      </Button>
                    </div>
                    {refundEntry && (
                      <span className="text-sm font-semibold tabular-nums text-heading">
                        {refundEntry.lineTotal.toFixed(2)}{" "}
                        <span className="text-[11px] font-medium text-muted-fg">{dict.returns.currency}</span>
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
              <div key={line.id} className="rounded-lg border border-border-subtle bg-bg-app p-3 text-sm">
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
                      onClick={() => setReason((prev) => (prev.trim() === preset ? "" : preset))}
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
              <h3 className="text-sm font-bold text-heading">{dict.returns.refundMethodTitle}</h3>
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
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-fg">{option.hint}</span>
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
                  <p className="mt-1.5 text-[11px] text-muted-fg">{dict.returns.bankReferenceHint}</p>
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
              <h3 className="text-sm font-bold text-heading">{dict.returns.summaryTitle}</h3>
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
                    <span className="text-xs font-medium text-muted-fg">{dict.returns.currency}</span>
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
              <Button type="submit" variant="primary" className="mt-4 h-10 w-full text-sm font-semibold">
                {dict.returns.submitRefund(refundTotals.grandTotal.toFixed(2))}
              </Button>
              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-fg">
                <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />
                <span>{dict.returns.refundNote}</span>
              </p>
            </section>
          </aside>
        </div>
      </form>
    );
  }

  function renderDoneStep(result: SubmittedReturn) {
    const restocked = result.lines.filter((entry) => entry.restock);
    const notRestocked = result.lines.filter((entry) => !entry.restock);
    const listSeparator = locale === "ar" ? "، " : ", ";
    const joinItems = (entries: SubmittedLine[]) =>
      entries
        .map((entry) => `${formatQuantity(entry.quantity)} ${unitLabel(entry.line.unit)} × ${entry.line.productName}`)
        .join(listSeparator);
    const hasDiscount = result.lines.some((entry) => entry.discount > 0);
    const MethodIcon = result.method === "CASH" ? Banknote : Landmark;
    const refundedAmount = amountText(result.totals.grandTotal);

    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <section className={CARD_CLASS}>
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
              <Check className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-heading">{dict.returns.successTitle}</h2>
              <p className="mt-0.5 text-sm text-body">
                {dict.returns.creditNoteIssued(result.creditNoteNumber, RECEIPT.number)}
              </p>
            </div>
          </div>

          <dl className="mt-4 grid gap-3 rounded-lg border border-border-subtle bg-bg-app p-3 sm:grid-cols-3 sm:gap-4">
            <div className="min-w-0">
              <dt className={SECTION_LABEL}>{dict.returns.refundedLabel}</dt>
              <dd className="text-lg font-bold tabular-nums text-heading">{refundedAmount}</dd>
            </div>
            <div className="min-w-0">
              <dt className={SECTION_LABEL}>{dict.returns.methodLabel}</dt>
              <dd className="flex items-center gap-1.5 text-sm font-semibold text-heading">
                <MethodIcon className="size-4 text-primary" aria-hidden />
                {methodLabel(result.method)}
              </dd>
              {result.reference && (
                <dd className="mt-0.5 break-words text-[11px] text-muted-fg">
                  {dict.returns.reference}: {result.reference}
                </dd>
              )}
            </div>
            <div className="min-w-0">
              <dt className={SECTION_LABEL}>{dict.returns.originalReceipt}</dt>
              <dd className="text-sm font-semibold tabular-nums text-heading">#{RECEIPT.number}</dd>
            </div>
          </dl>

          <h3 className="mt-5 text-sm font-bold text-heading">{dict.returns.whatHappenedTitle}</h3>
          <ul className="mt-2.5 flex flex-col gap-2.5 text-xs leading-relaxed text-body">
            {restocked.length > 0 ? (
              <li className="flex items-start gap-2">
                <PackageCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span dir="auto">{dict.returns.restockedItems(joinItems(restocked))}</span>
              </li>
            ) : (
              <li className="flex items-start gap-2">
                <PackageX className="mt-0.5 size-4 shrink-0 text-muted-fg" aria-hidden />
                <span>{dict.returns.doneNoRestock}</span>
              </li>
            )}
            {notRestocked.length > 0 && (
              <li className="flex items-start gap-2">
                <PackageX className="mt-0.5 size-4 shrink-0 text-muted-fg" aria-hidden />
                <span dir="auto">{dict.returns.notRestockedItems(joinItems(notRestocked))}</span>
              </li>
            )}
            <li className="flex items-start gap-2">
              <MethodIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{dict.returns.doneRefund(methodLabel(result.method), refundedAmount)}</span>
            </li>
            <li className="flex items-start gap-2">
              <QrCode className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{dict.returns.doneZatca}</span>
            </li>
            <li className="flex items-start gap-2">
              <ReceiptText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{dict.returns.doneList}</span>
            </li>
          </ul>

          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="primary"
              className="h-10 px-4 text-sm font-semibold"
              onClick={resetDemo}
            >
              <RotateCcw className="size-4" aria-hidden />
              {dict.returns.startOver}
            </Button>
          </div>
        </section>

        <section className="flex flex-col items-center gap-3">
          <h3 className="text-sm font-bold text-heading">{dict.returns.creditNotePreviewTitle}</h3>

          {/* Mirrors the real thermal print layout (src/components/receipts/receipt-print-thermal.tsx).
              The app's printed receipts are always dir="ltr" and bilingual, so the
              preview keeps that same fixed layout regardless of UI language. */}
          <div
            dir="ltr"
            className="mx-auto w-[80mm] max-w-full rounded-lg bg-white p-3 font-sans text-sm text-black shadow-[0_4px_16px_rgba(0,0,0,0.12)] ring-1 ring-black/5"
          >
            <div className="mb-3 text-center">
              <div className="text-lg font-bold">{tenant.tradeNameAr ?? tenant.tradeNameEn}</div>
              <div className="mt-1 text-xs">
                {tenant.legalName} — VAT {tenant.vatNumber}
              </div>
            </div>

            <div className="mb-3 text-xs">
              <div>إشعار دائن / Credit Note #{result.creditNoteNumber}</div>
              <div>{formatRiyadhDateTime(result.createdAt)}</div>
              <div>الفاتورة الأصلية / Original Receipt: #{RECEIPT.number}</div>
            </div>

            <div className="mb-3 border-y border-black py-2 text-xs">
              <div>العميل / Customer: {RECEIPT.customerName}</div>
              <div>VAT ID: {RECEIPT.customerVatId}</div>
              <div>
                السبب / Reason: <span dir="auto">{result.reason}</span>
              </div>
            </div>

            <table className="w-full text-[10px] leading-snug">
              <thead>
                <tr className="border-b border-black text-left">
                  <th className="py-1 pe-1.5">المنتج / Item</th>
                  <th className="py-1 ps-1 text-right">Qty</th>
                  <th className="py-1 ps-1 text-right">Price</th>
                  {hasDiscount && <th className="py-1 ps-1 text-right">Discount</th>}
                  <th className="py-1 ps-1 text-right">VAT</th>
                  <th className="py-1 ps-1 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {result.lines.map((entry) => (
                  <tr key={entry.line.id} className="border-b border-gray-300 align-top">
                    <td className="py-1 pe-1.5">{entry.line.productName}</td>
                    <td className="whitespace-nowrap py-1 ps-1 text-right">{formatQuantity(entry.quantity)}</td>
                    <td className="whitespace-nowrap py-1 ps-1 text-right">{entry.line.unitPrice.toFixed(2)}</td>
                    {hasDiscount && (
                      <td className="whitespace-nowrap py-1 ps-1 text-right">{entry.discount.toFixed(2)}</td>
                    )}
                    <td className="whitespace-nowrap py-1 ps-1 text-right">{entry.lineVat.toFixed(2)}</td>
                    <td className="whitespace-nowrap py-1 ps-1 text-right">{entry.lineTotal.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-3 flex flex-col gap-1 text-xs">
              <div className="flex justify-between gap-2">
                <span>الإجمالي الفرعي / Subtotal</span>
                <span>{result.totals.subtotal.toFixed(2)} SAR</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>ضريبة القيمة المضافة / VAT Total</span>
                <span>{result.totals.vatTotal.toFixed(2)} SAR</span>
              </div>
              <div className="flex justify-between gap-2 text-sm font-bold">
                <span>الإجمالي / Grand Total</span>
                <span>{result.totals.grandTotal.toFixed(2)} SAR</span>
              </div>
              <div className="flex justify-between gap-2 border-t border-black pt-1">
                <span>طريقة الاسترداد / Refund</span>
                <span dir="auto" className="text-end">
                  {result.method === "CASH"
                    ? "Cash / نقدًا"
                    : `Bank transfer / تحويل بنكي${result.reference ? ` (${result.reference})` : ""}`}
                </span>
              </div>
            </div>

            {result.notes && (
              <div className="mt-3 text-xs">
                ملاحظات / Notes: <span dir="auto">{result.notes}</span>
              </div>
            )}

            <div className="mx-auto mt-4 flex h-28 w-28 flex-col items-center justify-center gap-1 rounded border border-dashed border-gray-400 text-center text-[10px] text-gray-500">
              <QrCode className="size-8" aria-hidden />
              <span>ZATCA QR</span>
            </div>
          </div>

          <p className="max-w-md text-center text-[11px] leading-relaxed text-muted-fg">
            {dict.returns.previewCaption}
          </p>
        </section>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="mx-auto flex max-w-5xl flex-col gap-4">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold text-heading">{dict.returns.demoTitle}</h1>
          <Badge
            variant="outline"
            className="border-accent-beige bg-accent-beige/20 text-[10px] font-bold uppercase tracking-wider text-body"
          >
            {dict.returns.demoBadge}
          </Badge>
        </div>
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg border border-accent-beige/60 bg-accent-beige/15 px-3 py-2.5 text-xs leading-relaxed text-body"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <p>{dict.returns.demoNotice}</p>
        </div>
        {renderSteps()}
      </header>

      {step === "receipt" && renderReceiptStep()}
      {step === "return" && renderReturnForm()}
      {step === "done" && submitted && renderDoneStep(submitted)}
    </div>
  );
}
