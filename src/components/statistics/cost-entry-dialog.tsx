"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n/language-provider";
import { cn } from "@/lib/utils";
import {
  COSTING_CATEGORY_COLORS,
  COSTING_CATEGORY_KEYS,
  COSTING_PAYMENT_METHODS,
  type CostingCategoryKey,
  type CostingEntryDto,
  type CostingPaymentMethod,
} from "@/lib/statistics/costing-types";
import { isSupportedSalesDateKey } from "@/lib/statistics/sales-period";

const LABEL_CLASS =
  "mb-1.5 block text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted-fg";
const FIELD_CLASS =
  "h-9 rounded-lg border-[#D5DFD9] bg-white px-2.5 text-[13.5px] text-heading focus-visible:border-primary focus-visible:ring-primary/15";

interface CostEntryDialogProps {
  open: boolean;
  // null = add a new cost; otherwise edit this entry.
  entry: CostingEntryDto | null;
  todayKey: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (entry: CostingEntryDto, action: "created" | "updated") => void;
}

export function CostEntryDialog({
  open,
  entry,
  todayKey,
  onOpenChange,
  onSaved,
}: CostEntryDialogProps) {
  const { dict } = useLocale();
  const costingDict = dict.statistics.costing;

  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayKey);
  const [category, setCategory] = useState<CostingCategoryKey>("other");
  const [note, setNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<CostingPaymentMethod>("CASH");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Reset the form each time the dialog opens (or switches between add/edit)
  // so a cancelled edit never leaks into the next open.
  useEffect(() => {
    if (!open) return;
    setAmount(entry ? entry.amount : "");
    setDate(entry ? entry.date : todayKey);
    setCategory(entry ? entry.category : "other");
    setNote(entry ? (entry.note ?? "") : "");
    setPaymentMethod(entry ? entry.paymentMethod : "CASH");
    setError(null);
    setSaving(false);
  }, [open, entry, todayKey]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError(costingDict.amountError);
      return;
    }
    if (!isSupportedSalesDateKey(date) || date > todayKey) {
      setError(costingDict.dateError);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const url = entry ? `/api/costing-entries/${entry.id}` : "/api/costing-entries";
      const response = await fetch(url, {
        method: entry ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: parsedAmount,
          date,
          category,
          note: note.trim() === "" ? null : note.trim(),
          paymentMethod,
        }),
      });
      if (!response.ok) throw new Error("failed");
      const saved = (await response.json()) as CostingEntryDto;
      onSaved(saved, entry ? "updated" : "created");
    } catch {
      setError(costingDict.saveError);
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[460px]">
        <DialogHeader className="gap-1 px-[18px] pt-4">
          <DialogTitle className="text-[17px] font-bold text-heading">
            {entry ? costingDict.editEntryTitle : costingDict.newEntryTitle}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-fg">
            {costingDict.newEntrySubtitle}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate>
          <div className="flex flex-col gap-3 px-[18px] pb-1 pt-3.5">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label htmlFor="cost-amount" className={LABEL_CLASS}>
                  {costingDict.amountLabel}
                </Label>
                <Input
                  id="cost-amount"
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="0.01"
                  placeholder="0.00"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  className={FIELD_CLASS}
                  autoFocus
                  required
                />
              </div>
              <div>
                <Label htmlFor="cost-date" className={LABEL_CLASS}>
                  {costingDict.dateLabel}
                </Label>
                <Input
                  id="cost-date"
                  type="date"
                  value={date}
                  max={todayKey}
                  onChange={(event) => setDate(event.target.value)}
                  className={FIELD_CLASS}
                  required
                />
              </div>
            </div>

            <div>
              <span className={LABEL_CLASS}>{costingDict.categoryLabel}</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={costingDict.categoryLabel}>
                {COSTING_CATEGORY_KEYS.map((key) => {
                  const active = category === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategory(key)}
                      className={cn(
                        "cursor-pointer rounded-full border px-2.5 py-1.5 text-xs font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-primary/20",
                        active
                          ? "border-transparent text-white"
                          : "border-[#D5DFD9] bg-white text-[#4E5C54] hover:bg-[#F3F7F4]"
                      )}
                      style={active ? { backgroundColor: COSTING_CATEGORY_COLORS[key] } : undefined}
                    >
                      {costingDict.categories[key]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <Label htmlFor="cost-note" className={LABEL_CLASS}>
                {costingDict.noteLabel}
              </Label>
              <textarea
                id="cost-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={costingDict.notePlaceholder}
                maxLength={500}
                className="min-h-[70px] w-full resize-y rounded-lg border border-[#D5DFD9] bg-white px-2.5 py-2 text-[13.5px] text-heading outline-none placeholder:text-muted-fg focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/15"
              />
            </div>

            <div>
              <span className={LABEL_CLASS}>{costingDict.paidByLabel}</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label={costingDict.paidByLabel}>
                {COSTING_PAYMENT_METHODS.map((method) => {
                  const active = paymentMethod === method;
                  return (
                    <button
                      key={method}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPaymentMethod(method)}
                      className={cn(
                        "h-[34px] cursor-pointer rounded-lg border text-[12.5px] font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-primary/20",
                        active
                          ? "border-transparent bg-primary text-white"
                          : "border-[#D5DFD9] bg-white text-[#4E5C54] hover:bg-[#F3F7F4]"
                      )}
                    >
                      {method === "CASH"
                        ? costingDict.paymentMethods.cash
                        : costingDict.paymentMethods.bank}
                    </button>
                  );
                })}
              </div>
            </div>

            {error && (
              <p role="alert" className="text-xs text-red-600">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mx-0 mb-0 mt-3.5 rounded-none border-[#EEF3F0] bg-transparent px-[18px] pb-[18px] pt-3.5">
            <Button
              type="button"
              variant="outline"
              className="h-9 px-3.5 text-[13px] font-semibold"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {dict.common.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="h-9 px-3.5 text-[13px] font-semibold"
              disabled={saving}
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              {entry ? costingDict.saveChanges : costingDict.saveCost}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
