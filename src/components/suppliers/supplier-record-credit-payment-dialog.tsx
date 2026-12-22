"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n/language-provider";
import {
  evaluateCreditPaymentForm,
  formatCents,
  halfCreditAmountCents,
  moneyToCents,
  type CreditPaymentFormError,
} from "@/lib/suppliers/credit";
import type {
  RecordSupplierCreditPaymentResult,
  SupplierCreditPaymentMethodValue,
} from "@/lib/suppliers/credit-types";

const LABEL_CLASS = "mb-1.5 block text-[10.5px] font-bold uppercase tracking-wider text-muted-fg";
const MAX_NOTE_LENGTH = 200;

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `sp-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function SupplierRecordCreditPaymentDialog({
  supplier,
  outstanding,
  onOpenChange,
  onRecorded,
  onBalanceStale,
}: {
  supplier: { id: string; name: string; phone: string | null };
  outstanding: string;
  onOpenChange: (open: boolean) => void;
  onRecorded: (result: RecordSupplierCreditPaymentResult) => void;
  onBalanceStale: () => void | Promise<void>;
}) {
  const { dict } = useLocale();
  const credit = dict.supplierCredit;
  const [amount, setAmount] = useState(outstanding);
  const [method, setMethod] = useState<SupplierCreditPaymentMethodValue>("CASH");
  const [note, setNote] = useState("");
  const [generateReceipt, setGenerateReceipt] = useState(true);
  const [touched, setTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string>(newIdempotencyKey());
  const amountInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      amountInputRef.current?.focus();
      amountInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const outstandingCents = useMemo(() => {
    try {
      return moneyToCents(outstanding);
    } catch {
      return 0;
    }
  }, [outstanding]);

  const halfCents = halfCreditAmountCents(outstandingCents);
  const evaluation = useMemo(
    () => evaluateCreditPaymentForm(amount, formatCents(outstandingCents)),
    [amount, outstandingCents]
  );
  const showValidation = touched || submitAttempted;
  const showAmountError = showValidation && evaluation.error !== null;

  function validationMessage(code: CreditPaymentFormError): string {
    switch (code) {
      case "required":
        return credit.validationRequired;
      case "not_positive":
        return credit.validationNotPositive;
      case "too_many_decimals":
        return credit.validationTooManyDecimals;
      case "too_large":
        return credit.validationTooLarge;
      case "exceeds":
        return credit.validationExceeds(formatCents(outstandingCents));
      default:
        return credit.validationInvalid;
    }
  }

  function resetIdempotencyKey() {
    idempotencyKeyRef.current = newIdempotencyKey();
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && saving) return;
    onOpenChange(nextOpen);
  }

  function handleAmountChange(value: string) {
    setAmount(value);
    resetIdempotencyKey();
    setError(null);
  }

  function handleMethodChange(value: SupplierCreditPaymentMethodValue) {
    setMethod(value);
    resetIdempotencyKey();
    setError(null);
  }

  function handleNoteChange(value: string) {
    setNote(value);
    resetIdempotencyKey();
    setError(null);
  }

  function handleGenerateReceiptChange(value: boolean) {
    setGenerateReceipt(value);
    resetIdempotencyKey();
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSubmitAttempted(true);
    setError(null);

    if (outstandingCents <= 0) {
      setError(credit.errorNoOutstanding);
      return;
    }
    if (evaluation.error || !evaluation.amount) {
      amountInputRef.current?.focus();
      return;
    }

    setSaving(true);
    try {
      let response: Response;
      try {
        response = await fetch(`/api/suppliers/${encodeURIComponent(supplier.id)}/credit-payments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: evaluation.amount,
            method,
            note: note.trim() || null,
            generateReceipt,
            idempotencyKey: idempotencyKeyRef.current,
          }),
        });
      } catch {
        // Keep the same idempotency key so retrying after a transport failure
        // can never record the payment twice.
        setError(credit.errorGeneric);
        return;
      }

      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.payment) {
        const code = typeof body?.code === "string" ? body.code : "";
        if (code === "NO_OUTSTANDING_CREDIT") {
          setError(credit.errorNoOutstanding);
          void onBalanceStale();
          return;
        }
        if (code === "AMOUNT_EXCEEDS_OUTSTANDING") {
          setError(credit.errorAmountExceeds);
          void onBalanceStale();
          return;
        }
        if (code === "IDEMPOTENCY_CONFLICT") resetIdempotencyKey();
        setError(
          code === "IDEMPOTENCY_CONFLICT"
            ? credit.errorGeneric
            : typeof body?.error === "string" && body.error
              ? body.error
              : credit.errorGeneric
        );
        return;
      }

      const result = body as RecordSupplierCreditPaymentResult;
      onRecorded(result);
      onOpenChange(false);
    } catch {
      setError(credit.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  const previewAmount = evaluation.amount ?? formatCents(0);
  const previewRemaining = evaluation.remainingAfter;

  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{credit.paymentDialogTitle}</DialogTitle>
          <DialogDescription>{credit.paymentDialogSubtitle}</DialogDescription>
          <p className="text-xs font-medium text-body">
            {supplier.name}
            {supplier.phone ? ` · ${supplier.phone}` : ""}
          </p>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <span className="text-xs font-semibold text-amber-800">{credit.outstandingCallout}</span>
            <span className="text-base font-bold text-amber-900 tabular-nums">
              {formatCents(outstandingCents)} {credit.currency}
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="supplier-credit-payment-amount" className={LABEL_CLASS}>
                {credit.amountLabel}
              </Label>
              <div className="mb-1.5 flex gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={saving}
                  onClick={() => handleAmountChange(formatCents(outstandingCents))}
                >
                  {credit.fullBalance}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={saving || halfCents <= 0}
                  onClick={() => handleAmountChange(formatCents(halfCents))}
                >
                  {credit.half}
                </Button>
              </div>
            </div>
            <div className="relative">
              <Input
                ref={amountInputRef}
                id="supplier-credit-payment-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => handleAmountChange(e.target.value)}
                onBlur={() => setTouched(true)}
                disabled={saving}
                aria-invalid={showAmountError}
                aria-describedby={showAmountError ? "supplier-credit-payment-amount-error" : undefined}
                className="h-11 pe-12 text-lg font-bold tabular-nums"
              />
              <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-fg">
                {credit.currency}
              </span>
            </div>
            {showAmountError && (
              <p id="supplier-credit-payment-amount-error" role="alert" className="mt-1.5 text-xs text-red-600">
                {validationMessage(evaluation.error!)}
              </p>
            )}
          </div>

          <div>
            <span className={LABEL_CLASS}>{credit.methodLabel}</span>
            <div role="group" aria-label={credit.methodLabel} className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "CASH", label: credit.methodCash },
                  { value: "BANK", label: credit.methodBank },
                ] as const satisfies readonly { value: SupplierCreditPaymentMethodValue; label: string }[]
              ).map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  variant={method === option.value ? "primary" : "outline"}
                  aria-pressed={method === option.value}
                  disabled={saving}
                  className="w-full"
                  onClick={() => handleMethodChange(option.value)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>

          <div>
            <Label htmlFor="supplier-credit-payment-note" className={LABEL_CLASS}>
              {credit.noteLabel}
            </Label>
            <Input
              id="supplier-credit-payment-note"
              value={note}
              maxLength={MAX_NOTE_LENGTH}
              placeholder={credit.notePlaceholder}
              disabled={saving}
              onChange={(e) => handleNoteChange(e.target.value)}
              autoComplete="off"
            />
            <p className="mt-1 text-[11px] text-muted-fg">{credit.noteHint}</p>
          </div>

          <label
            htmlFor="supplier-credit-payment-generate-receipt"
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-subtle p-3"
          >
            <Checkbox
              id="supplier-credit-payment-generate-receipt"
              checked={generateReceipt}
              disabled={saving}
              onCheckedChange={(checked) => handleGenerateReceiptChange(checked === true)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-heading">{credit.generateReceiptLabel}</span>
              <span className="mt-0.5 block text-xs text-muted-fg">{credit.generateReceiptHint}</span>
            </span>
          </label>

          <div
            aria-live="polite"
            className="space-y-1.5 rounded-lg border border-border-subtle bg-muted/40 p-3 text-sm"
          >
            <div className="text-xs font-semibold text-body">{credit.paymentPreview}</div>
            <div className="flex justify-between gap-3">
              <span className="text-body">{credit.paymentPreviewAmount}</span>
              <span className="font-semibold text-heading tabular-nums">
                {previewAmount} {credit.currency}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-body">{credit.paymentPreviewRemaining}</span>
              <span className="font-semibold text-heading tabular-nums">
                {previewRemaining !== null ? `${previewRemaining} ${credit.currency}` : "—"}
              </span>
            </div>
          </div>

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => handleOpenChange(false)}>
              {dict.common.cancel}
            </Button>
            <Button type="submit" variant="primary" disabled={saving || outstandingCents <= 0}>
              {saving && <Loader2Icon className="size-3.5 animate-spin" />}
              {saving
                ? credit.recording
                : generateReceipt
                  ? credit.submitWithReceipt
                  : credit.submitWithoutReceipt}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
