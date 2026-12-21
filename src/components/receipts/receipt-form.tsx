"use client";

import { useMemo, useState } from "react";
import type { Customer } from "@prisma/client";
import { Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProductFormDialog } from "@/components/products/product-form-dialog";
import { PrintModal } from "@/components/documents/print-modal";
import type { SerializedProduct } from "@/components/products/products-client";
import { round3, calculateLine, calculateLineFromTotal, calculateDocumentTotals } from "@/lib/receipts/calculate-totals";
import { normalizeMobile } from "@/lib/customers/contact";
import type { ReceiptPaymentMethod } from "@/lib/receipts/payment-method";
import { formatQuotationNumber } from "@/lib/quotations/quotation-number";
import { issueNumber } from "@/lib/offline/lease-store";
import { enqueuePending } from "@/lib/offline/outbox";
import { buildOfflinePrintData, type OfflineResolvedLine } from "@/lib/offline/print-data";
import { useOnlineStatus } from "@/lib/offline/connectivity";
import { useLocale } from "@/lib/i18n/language-provider";
import { useToast } from "@/lib/toast/toast-provider";
import { CustomerSection, type CustomerDraft } from "./customer-section";
import { ItemsSection, type ReceiptLine } from "./items-section";

interface QuotationPrefillLine {
  productId: string;
  sku: string | null;
  productName: string;
  productNameAr: string | null;
  unit: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  vatRate: string;
  stockAtAdd: string;
}

interface QuotationPrefill {
  number: number;
  customer: { name: string; vatId: string; crNumber: string; phone: string; address: string };
  lines: QuotationPrefillLine[];
}

const EMPTY_CUSTOMER_DRAFT: CustomerDraft = { name: "", vatId: "", crNumber: "", phone: "", address: "" };

interface ReceiptFormProps {
  initialCustomers: Customer[];
  initialProducts: SerializedProduct[];
  defaultVatRate: string;
}

interface ReceiptPayload {
  customer: CustomerDraft;
  lines: { productId: string; quantity: string; discount: string; unitPrice: string; lineTotal?: string }[];
  notes: string;
  paymentMethod: ReceiptPaymentMethod;
}

export function ReceiptForm({ initialCustomers, initialProducts, defaultVatRate }: ReceiptFormProps) {
  const { dict } = useLocale();
  const { toast } = useToast();
  const online = useOnlineStatus();
  const [customers, setCustomers] = useState(initialCustomers);
  const [products, setProducts] = useState(initialProducts);

  const [customerDraft, setCustomerDraft] = useState<CustomerDraft>(EMPTY_CUSTOMER_DRAFT);

  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<ReceiptPaymentMethod | null>(null);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printModalId, setPrintModalId] = useState<string | null>(null);
  const [offlinePrintData, setOfflinePrintData] = useState<Awaited<ReturnType<typeof buildOfflinePrintData>> | null>(
    null
  );

  // Resolves each line's VAT the same way the server does (Task 2): the product's
  // own override if it has one, otherwise the tenant's real default -- never a
  // hardcoded 0%, which would silently understate every default-VAT line's total
  // on screen relative to what actually gets saved. `unitPrice` is rounded to 3dp
  // here too, matching the server's own `round3` on the same field (route.ts) --
  // a manually-typed sub-thousandth price would otherwise feed an unrounded value
  // into `calculateLine` on screen but a rounded one on save, producing two
  // different totals for the same typed input.
  //
  // A line with `totalOverride` set uses `calculateLineFromTotal` instead --
  // trusting the typed total exactly rather than re-deriving it by forward-
  // computing from `unitPrice`, which for some quantity/VAT-rate/total
  // combinations can never reproduce the exact target (see calculate-totals.ts).
  const lineTotals = useMemo(
    () =>
      lines.map((line) =>
        line.totalOverride !== null
          ? calculateLineFromTotal({
              lineTotal: Number(line.totalOverride),
              quantity: Number(line.quantity),
              vatRate: Number(line.vatRate ?? defaultVatRate),
              discount: Number(line.discount),
            })
          : calculateLine({
              unitPrice: round3(Number(line.unitPrice)),
              quantity: Number(line.quantity),
              vatRate: Number(line.vatRate ?? defaultVatRate),
              discount: Number(line.discount),
            })
      ),
    [lines, defaultVatRate]
  );
  const documentTotals = useMemo(() => calculateDocumentTotals(lineTotals), [lineTotals]);

  // Selecting the same product twice (e.g. scanning its barcode again) bumps
  // the existing row's quantity instead of adding a duplicate row -- a second
  // line for the same product isn't a meaningful distinction to a cashier, and
  // duplicate rows make the receipt harder to scan at a glance.
  function addLine(product: SerializedProduct) {
    setLines((prev) => {
      const existing = prev.find((line) => line.productId === product.id);
      if (existing) {
        return prev.map((line) =>
          line.key === existing.key ? { ...line, quantity: String(Number(line.quantity) + 1) } : line
        );
      }
      return [
        ...prev,
        {
          key: `${product.id}-${prev.length}-${Date.now()}`,
          productId: product.id,
          sku: product.sku,
          productName: product.nameEn,
          productNameAr: product.nameAr,
          unit: product.unit,
          quantity: "1",
          unitPrice: product.unitPrice,
          discount: "0",
          vatRate: product.vatRate,
          stockAtAdd: product.quantity,
          totalOverride: null,
        },
      ];
    });
  }

  // "Load from quotation": merges an approved quotation's lines/customer into
  // whatever's already on the form, same additive spirit as scanning a
  // barcode twice -- a matching product bumps quantity instead of duplicating
  // the row, and customer fields only fill in whatever the cashier hasn't
  // already typed by hand. Price/discount/VAT come from the quotation's own
  // saved line values (what was actually quoted), not the product's current
  // catalog price.
  async function handleSelectQuotation(quotationId: string) {
    try {
      const response = await fetch(`/api/quotations/${quotationId}/for-receipt`);
      const body = await response.json();
      if (!response.ok) {
        toast.error(body.error ?? dict.documentForm.itemsSection.quotationLoadError);
        return;
      }
      const prefill = body as QuotationPrefill;

      setCustomerDraft((prev) => ({
        name: prev.name || prefill.customer.name,
        vatId: prev.vatId || prefill.customer.vatId,
        crNumber: prev.crNumber || prefill.customer.crNumber,
        phone: prev.phone || prefill.customer.phone,
        address: prev.address || prefill.customer.address,
      }));

      setLines((prev) => {
        const next = [...prev];
        for (const line of prefill.lines) {
          const existingIndex = next.findIndex((l) => l.productId === line.productId);
          if (existingIndex !== -1) {
            next[existingIndex] = {
              ...next[existingIndex],
              quantity: String(Number(next[existingIndex].quantity) + Number(line.quantity)),
            };
          } else {
            next.push({
              key: `${line.productId}-${next.length}-${Date.now()}`,
              productId: line.productId,
              sku: line.sku,
              productName: line.productName,
              productNameAr: line.productNameAr,
              unit: line.unit,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              discount: line.discount,
              vatRate: line.vatRate,
              stockAtAdd: line.stockAtAdd,
              totalOverride: null,
            });
          }
        }
        return next;
      });

      toast.success(dict.documentForm.itemsSection.quotationLoadedToast(formatQuotationNumber(prefill.number)));
    } catch {
      toast.error(dict.documentForm.itemsSection.quotationLoadError);
    }
  }

  function handleQuickCreateSaved(product: SerializedProduct) {
    setProducts((prev) => [...prev, product]);
    addLine(product);
    setQuickCreateOpen(false);
  }

  // The cashier can override a line's Unit Price directly -- a manual price at the
  // point of sale (see the trust-boundary note in route.ts). This is a plain
  // forward-direction edit, same as quantity/discount -- and it un-pins any Total
  // that was previously typed for this line, reverting to normal unit-price-driven
  // computation.
  function handleUnitPriceChange(key: string, unitPrice: string) {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, unitPrice, totalOverride: null } : line)));
  }

  // Editing Total pins this line's subtotal/VAT/total to the typed value exactly
  // (calculateLineFromTotal, in the `lineTotals` useMemo above) instead of trying
  // to back-solve a unit price that would reproduce it -- for some quantity/VAT-
  // rate/total combinations no such unit price exists at any precision (see
  // calculate-totals.ts). `unitPrice` is still updated here, to the total's own
  // derived value, purely so the Price column doesn't show a stale number. A
  // genuinely unparsable or negative total is ignored -- the line keeps its last
  // valid state rather than being corrupted by a stray edit. A cleared field
  // parses as `0`, same as Unit Price, and is honored as an explicit zero rather
  // than being ignored -- it's indistinguishable from deliberately typing "0".
  function handleTotalChange(key: string, rawTotal: string) {
    const newTotal = Number(rawTotal);
    if (!Number.isFinite(newTotal) || newTotal < 0) return;
    setLines((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line;
        const quantity = Number(line.quantity);
        if (!(quantity > 0)) return line;
        const vatRate = Number(line.vatRate ?? defaultVatRate);
        const { unitPrice } = calculateLineFromTotal({
          lineTotal: newTotal,
          quantity,
          discount: Number(line.discount),
          vatRate,
        });
        return { ...line, unitPrice: unitPrice.toFixed(3), totalOverride: rawTotal };
      })
    );
  }

  function resetForm() {
    setCustomerDraft(EMPTY_CUSTOMER_DRAFT);
    setLines([]);
    setNotes("");
    setPaymentMethod(null);
    setError(null);
  }

  function hasCreditCustomer() {
    return customerDraft.name.trim().length > 0 && normalizeMobile(customerDraft.phone).length > 0;
  }

  function handleCustomerDraftChange(next: CustomerDraft) {
    setCustomerDraft(next);
    if (
      error === dict.documentForm.payment.creditRequiresCustomer &&
      next.name.trim().length > 0 &&
      normalizeMobile(next.phone).length > 0
    ) {
      setError(null);
    }
  }

  async function handleSave(printAfter: boolean) {
    if (lines.length === 0) {
      setError(dict.documentForm.totals.addAtLeastOneItem);
      return;
    }
    if (!paymentMethod) {
      setError(dict.documentForm.payment.requiredError);
      return;
    }
    // Guarded here (before both the online save and the offline queue) so a
    // walk-in credit sale is rejected consistently and is never queued.
    if (paymentMethod === "CREDIT" && !hasCreditCustomer()) {
      setError(dict.documentForm.payment.creditRequiresCustomer);
      return;
    }
    setSaving(true);
    setError(null);

    const payload: ReceiptPayload = {
      customer: customerDraft,
      lines: lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        discount: line.discount,
        unitPrice: line.unitPrice,
        ...(line.totalOverride !== null ? { lineTotal: line.totalOverride } : {}),
      })),
      notes,
      paymentMethod,
    };

    // The real network save stays the first thing tried, and its success path is
    // exactly what it always was -- the offline outbox below is strictly a
    // fallback for when that save can't happen at all. A server that answers and
    // *rejects* the sale (a validation error, insufficient stock) is a real
    // answer, not a connectivity failure: it surfaces the error and stops, it
    // does not get queued.
    if (online) {
      // Only the `fetch` call itself is guarded here, and only so a genuine
      // transport failure can fall through to the offline outbox. Parsing the
      // response is deliberately *outside* that catch: a reply that arrived but
      // can't be parsed (a 502/504 gateway HTML page, a NextAuth redirect, or
      // this route's own cold-Neon P2028 500 -- see the timeout notes in
      // src/app/api/receipts/route.ts) means the server answered and failed. That
      // is a server error to show the cashier, not a reason to queue the sale
      // offline behind a green "saved" toast it would never sync out of.
      let response: Response | null = null;
      try {
        response = await fetch("/api/receipts", { method: "POST", body: JSON.stringify(payload) });
      } catch {
        // An actual network failure despite useOnlineStatus() reporting online
        // (the health ping only samples every 15s, so the connection can drop
        // between checks) -- fall through to the offline path below, same as
        // having been offline from the start.
        response = null;
      }

      if (response) {
        const body = await response.json().catch(() => null);
        if (body === null) {
          setError(dict.common.somethingWentWrong);
          setSaving(false);
          return;
        }

        if (!response.ok) {
          setError(body.error ?? dict.common.somethingWentWrong);
          setSaving(false);
          return;
        }

        const trimmedName = customerDraft.name.trim();
        const trimmedPhone = normalizeMobile(customerDraft.phone);
        if (trimmedName && trimmedPhone) {
          setCustomers((prev) => {
            if (prev.some((c) => c.id === body.customerId)) return prev;
            return [
              ...prev,
              {
                id: body.customerId,
                tenantId: "", // not used by any UI in this list -- fine to leave blank client-side
                name: trimmedName,
                vatId: customerDraft.vatId.trim() || null,
                crNumber: customerDraft.crNumber.trim() || null,
                phone: trimmedPhone,
                address: customerDraft.address.trim() || null,
                isWalkIn: false,
                isActive: true,
                createdAt: new Date(),
              },
            ];
          });
        }

        if (printAfter) {
          setPrintModalId(body.id);
          setSaving(false);
        } else {
          toast.success(dict.documentForm.totals.savedToast);
          resetForm();
          setSaving(false);
        }
        return;
      }
    }

    // Everything below touches IndexedDB, which can fail outright (blocked by
    // device policy, or a QuotaExceededError on a device that's been offline a
    // while -- not far-fetched, given what triggers this path in the first
    // place). Without this guard a rejection would leave `saving` stuck true:
    // both buttons disabled, cart still on screen, and no indication whether
    // the sale was recorded.
    try {
      const number = await issueNumber("SALES_RECEIPT");
      if (number === null) {
        setError(dict.documentForm.totals.offlineNumbersExhausted);
        setSaving(false);
        return;
      }

      const uuid = crypto.randomUUID();
      const createdAt = new Date().toISOString();

      // Resolved with the same round3 + calculateLine/calculateLineFromTotal +
      // VAT-resolution the server itself applies (src/app/api/receipts/route.ts),
      // so the receipt printed now from local data and the one the server writes
      // when this replays carry identical totals.
      const resolvedLines: OfflineResolvedLine[] = payload.lines.map((line) => {
        const product = products.find((p) => p.id === line.productId);
        const quantity = Number(line.quantity);
        const discount = Number(line.discount || 0);
        const vatRate = product?.vatRate != null ? Number(product.vatRate) : Number(defaultVatRate);
        const { lineSubtotal, lineVat, lineTotal } =
          line.lineTotal !== undefined
            ? calculateLineFromTotal({ lineTotal: Number(line.lineTotal), quantity, vatRate, discount })
            : calculateLine({ unitPrice: round3(Number(line.unitPrice)), quantity, vatRate, discount });
        return {
          id: line.productId,
          productName: product?.nameEn ?? "",
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          discount: line.discount,
          lineSubtotal,
          lineVat,
          lineTotal,
        };
      });

      const pending = {
        uuid,
        number,
        customer: {
          name: payload.customer.name,
          vatId: payload.customer.vatId,
          crNumber: payload.customer.crNumber,
          phone: payload.customer.phone,
          address: payload.customer.address,
        },
        lines: payload.lines.map((line) => ({
          productId: line.productId,
          quantity: Number(line.quantity),
          discount: Number(line.discount || 0),
          unitPrice: Number(line.unitPrice),
          ...(line.lineTotal !== undefined ? { lineTotal: Number(line.lineTotal) } : {}),
        })),
        notes: payload.notes,
        paymentMethod: payload.paymentMethod,
        createdAt,
        status: "pending" as const,
      };

      await enqueuePending("receipt", pending);

      const printData = await buildOfflinePrintData("receipt", pending, resolvedLines);

      toast.success(dict.documentForm.totals.savedOfflineToast);
      if (printAfter) {
        setOfflinePrintData(printData);
      } else {
        resetForm();
      }
      setSaving(false);
    } catch {
      setError(dict.common.somethingWentWrong);
      setSaving(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Below xl (1280px -- phones, and iPad Pro in portrait) this is a plain
          stacked column in DOM/reading order: Customer, Items, Notes, Pay by,
          Totals, and the page scrolls normally like any form. xl:grid-rows
          switches to the desktop layout, where explicit col-start/row-start
          placement re-arranges the same cards into Customer+Notes on row 1,
          Pay by on row 2, and Totals on row 3, with Items spanning the two
          right-hand lower rows and only the item rows scrolling (see
          items-section.tsx). */}
      {/* content-start: below xl the 4 cards are auto-height implicit rows, but
          the grid itself is stretched (flex-1) to fill the page -- without this,
          Grid's default align-content:stretch was distributing that leftover
          height back into each row, inflating the Items card (and everything
          else) taller than its actual content and starving the item rows of
          usable height inside it. Harmless at xl+: the explicit 1fr row there
          already consumes all leftover space on its own. */}
      <div className="grid flex-1 content-start grid-cols-1 gap-4 min-h-0 xl:grid-cols-[4fr_1fr] xl:grid-rows-[auto_auto_1fr]">
        <CustomerSection
          customers={customers}
          draft={customerDraft}
          onDraftChange={handleCustomerDraftChange}
          className="xl:col-start-1 xl:row-start-1"
        />

        <ItemsSection
          products={products}
          lines={lines}
          lineTotals={lineTotals}
          onAddLine={addLine}
          onRemoveLine={(key) => setLines((prev) => prev.filter((l) => l.key !== key))}
          onQuantityChange={(key, quantity) =>
            setLines((prev) => prev.map((l) => (l.key === key ? { ...l, quantity, totalOverride: null } : l)))
          }
          onUnitPriceChange={handleUnitPriceChange}
          onDiscountChange={(key, discount) =>
            setLines((prev) => prev.map((l) => (l.key === key ? { ...l, discount, totalOverride: null } : l)))
          }
          onTotalChange={handleTotalChange}
          onOpenQuickCreate={() => setQuickCreateOpen(true)}
          onSelectQuotation={handleSelectQuotation}
          className="xl:col-start-1 xl:row-start-2 xl:row-end-4 xl:min-h-0"
        />

        {/* overflow-visible: Card's default overflow-hidden makes CSS Grid treat this
            item's automatic minimum size (and its max-content contribution) as ~0 when
            sizing its auto row track below xl -- the row was collapsing to ~29px (just
            the Card's own padding) regardless of how much the header+textarea actually
            needed, clipping the whole Notes card to invisible. See the matching note in
            items-section.tsx and customer-section.tsx for the same root cause. */}
        <Card className="flex flex-col overflow-visible border border-border-subtle shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] [--card-spacing:13.5px] xl:col-start-2 xl:row-start-1">
          <CardHeader>
            <CardTitle className="text-heading">{dict.documentForm.notesTitle}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full flex-1 rounded-lg border border-input bg-transparent p-2.5 text-sm"
            />
          </CardContent>
        </Card>

        <Card className="overflow-visible border border-border-subtle shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] [--card-spacing:13.5px] xl:col-start-2 xl:row-start-2">
          <CardHeader>
            <CardTitle className="text-heading">{dict.documentForm.payment.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <div
              role="group"
              aria-label={dict.documentForm.payment.title}
              className="grid grid-cols-3 gap-2"
            >
              {(
                [
                  { value: "CASH", label: dict.documentForm.payment.cash },
                  { value: "BANK", label: dict.documentForm.payment.bank },
                  { value: "CREDIT", label: dict.documentForm.payment.credit },
                ] as const satisfies readonly { value: ReceiptPaymentMethod; label: string }[]
              ).map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  variant={paymentMethod === option.value ? "primary" : "outline"}
                  aria-pressed={paymentMethod === option.value}
                  className="w-full"
                  onClick={() => {
                    setPaymentMethod(option.value);
                    if (
                      error === dict.documentForm.payment.requiredError ||
                      error === dict.documentForm.payment.creditRequiresCustomer
                    ) {
                      setError(null);
                    }
                  }}
                >
                  {option.label}
                </Button>
              ))}
            </div>
            {paymentMethod === "CREDIT" && !hasCreditCustomer() && (
              <p className="mt-2 text-xs text-amber-700">
                {dict.documentForm.payment.creditRequiresCustomerHint}
              </p>
            )}
          </CardContent>
        </Card>

        <div className="xl:col-start-2 xl:row-start-3 xl:min-h-0">
          <Card className="border border-border-subtle shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] [--card-spacing:18.5px]">
            <CardHeader>
              <CardTitle className="text-heading">{dict.documentForm.totals.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {error && (
                <p role="alert" className="text-xs text-red-600">
                  {error}
                </p>
              )}
              <div className="flex justify-between text-sm text-body">
                <span>{dict.documentForm.totals.subtotal}</span>
                <span>{documentTotals.subtotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm text-body">
                <span>{dict.documentForm.totals.totalVat}</span>
                <span>{documentTotals.vatTotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-lg font-bold text-heading">
                <span>{dict.documentForm.totals.grandTotal}</span>
                <span>{documentTotals.grandTotal.toFixed(2)}</span>
              </div>
              <Button
                type="button"
                variant="primary"
                className="w-full"
                disabled={saving}
                onClick={() => handleSave(true)}
              >
                {saving && <Loader2Icon className="size-3.5 animate-spin" />}
                {saving ? dict.common.savingEllipsis : dict.documentForm.totals.savePrint}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={saving}
                onClick={() => handleSave(false)}
              >
                {saving && <Loader2Icon className="size-3.5 animate-spin" />}
                {saving ? dict.common.savingEllipsis : dict.common.save}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      <ProductFormDialog
        open={quickCreateOpen}
        product={null}
        onOpenChange={setQuickCreateOpen}
        onSaved={handleQuickCreateSaved}
        offlineCapable
      />

      <PrintModal
        kind="receipt"
        documentId={printModalId}
        initialData={offlinePrintData}
        onOpenChange={(open) => {
          if (!open) {
            setPrintModalId(null);
            setOfflinePrintData(null);
            resetForm();
          }
        }}
      />
    </div>
  );
}
