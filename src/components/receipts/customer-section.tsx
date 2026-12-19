"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import type { Customer } from "@prisma/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  findCustomerByMobile,
  getCustomerSuggestions,
  normalizeMobile,
} from "@/lib/customers/contact";
import { useLocale } from "@/lib/i18n/language-provider";
import { cn } from "@/lib/utils";

export interface CustomerDraft {
  name: string;
  vatId: string;
  crNumber: string;
  phone: string;
  address: string;
}

type SuggestionField = "name" | "vatId" | "phone";

const LABEL_CLASS = "mb-1.5 block text-[10.5px] font-bold uppercase tracking-wider text-muted-fg";

interface CustomerSectionProps {
  customers: Customer[];
  draft: CustomerDraft;
  onDraftChange: (draft: CustomerDraft) => void;
  className?: string;
}

function fillFromCustomer(customer: Customer): CustomerDraft {
  return {
    name: customer.name,
    vatId: customer.vatId ?? "",
    crNumber: customer.crNumber ?? "",
    phone: customer.phone ?? "",
    address: customer.address ?? "",
  };
}

export function CustomerSection({ customers, draft, onDraftChange, className }: CustomerSectionProps) {
  const { dict } = useLocale();
  const [openField, setOpenField] = useState<SuggestionField | null>(null);

  // Typing in any of the three searchable fields searches all three at once
  // (name, VAT ID, and mobile number) so a cashier can paste whichever detail
  // the customer gives them and pick the matching record.
  const query =
    openField === "name" ? draft.name : openField === "vatId" ? draft.vatId : openField === "phone" ? draft.phone : "";
  const suggestions = useMemo(() => getCustomerSuggestions(customers, query), [customers, query]);

  const normalizedMobile = normalizeMobile(draft.phone);
  const exactMobileMatch = useMemo(() => findCustomerByMobile(customers, draft.phone), [customers, draft.phone]);

  function selectSuggestion(customer: Customer) {
    onDraftChange(fillFromCustomer(customer));
    setOpenField(null);
  }

  // Delay closing just enough for a suggestion's mousedown to win over blur;
  // only the field that actually blurred may close its own list, so focusing
  // another field before the timer fires doesn't dismiss that field's list.
  function handleBlur(field: SuggestionField) {
    setTimeout(() => {
      setOpenField((current) => (current === field ? null : current));
    }, 150);
  }

  function handleSuggestionKeyDown(e: KeyboardEvent<HTMLInputElement>, field: SuggestionField) {
    if (e.key === "Escape") {
      setOpenField(null);
    } else if (e.key === "Enter" && openField === field && suggestions.length > 0) {
      e.preventDefault();
      selectSuggestion(suggestions[0]);
    }
  }

  function renderSuggestions(field: SuggestionField) {
    if (openField !== field || suggestions.length === 0) return null;
    return (
      <div className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-border-subtle bg-bg-card shadow-[0_4px_16px_rgba(16,44,30,0.12)]">
        {suggestions.map((customer) => (
          <button
            key={customer.id}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              selectSuggestion(customer);
            }}
            className="block w-full px-3 py-2 text-start text-sm hover:bg-bg-app"
          >
            <span className="text-heading">{customer.name}</span>
            {customer.phone && <span className="text-muted-fg"> — {customer.phone}</span>}
            {customer.vatId && <span className="text-muted-fg"> · {customer.vatId}</span>}
          </button>
        ))}
      </div>
    );
  }

  return (
    <Card
      className={cn(
        // See the matching note in items-section.tsx: overriding Card's default
        // overflow-hidden so the suggestion dropdowns aren't clipped to this
        // card's own (often short, especially on mobile) height.
        "overflow-visible border border-border-subtle shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] [--card-spacing:13.5px]",
        className
      )}
    >
      <CardHeader>
        <CardTitle className="text-heading">{dict.documentForm.customerSection.title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <div className="relative xl:col-span-3">
            <Label className={LABEL_CLASS}>{dict.documentForm.customerSection.name}</Label>
            <Input
              value={draft.name}
              onChange={(e) => onDraftChange({ ...draft, name: e.target.value })}
              onFocus={() => setOpenField("name")}
              onBlur={() => handleBlur("name")}
              onKeyDown={(e) => handleSuggestionKeyDown(e, "name")}
              autoComplete="off"
            />
            {renderSuggestions("name")}
          </div>
          <div className="xl:col-span-3">
            <Label className={LABEL_CLASS}>{dict.documentForm.customerSection.address}</Label>
            <Input value={draft.address} onChange={(e) => onDraftChange({ ...draft, address: e.target.value })} />
          </div>
          <div className="relative xl:col-span-2">
            <Label className={LABEL_CLASS}>{dict.documentForm.customerSection.vatId}</Label>
            <Input
              value={draft.vatId}
              onChange={(e) => onDraftChange({ ...draft, vatId: e.target.value })}
              onFocus={() => setOpenField("vatId")}
              onBlur={() => handleBlur("vatId")}
              onKeyDown={(e) => handleSuggestionKeyDown(e, "vatId")}
              autoComplete="off"
            />
            {renderSuggestions("vatId")}
          </div>
          <div className="xl:col-span-2">
            <Label className={LABEL_CLASS}>{dict.documentForm.customerSection.crNumber}</Label>
            <Input
              value={draft.crNumber}
              onChange={(e) => onDraftChange({ ...draft, crNumber: e.target.value })}
            />
          </div>
          <div className="xl:col-span-2">
            <div className="relative">
              <Label className={LABEL_CLASS}>{dict.documentForm.customerSection.phone}</Label>
              <Input
                value={draft.phone}
                onChange={(e) => onDraftChange({ ...draft, phone: e.target.value })}
                onFocus={() => setOpenField("phone")}
                onBlur={() => handleBlur("phone")}
                onKeyDown={(e) => handleSuggestionKeyDown(e, "phone")}
                autoComplete="off"
                inputMode="tel"
              />
              {renderSuggestions("phone")}
            </div>
            {normalizedMobile ? (
              <p className="mt-1 text-[11px] text-muted-fg">
                {exactMobileMatch
                  ? dict.documentForm.customerSection.mobileExistingHint(exactMobileMatch.name)
                  : dict.documentForm.customerSection.mobileNewHint}
              </p>
            ) : draft.name.trim() ? (
              <p className="mt-1 text-[11px] text-amber-600">
                {dict.documentForm.customerSection.mobileRequiredHint}
              </p>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
