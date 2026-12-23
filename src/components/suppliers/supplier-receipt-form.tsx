"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Supplier } from "@prisma/client";
import { ArrowLeftIcon, Camera, Loader2Icon, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BarcodeScannerModal } from "@/components/barcode-scanner-modal";
import { ProductFormDialog, getUnitOptions } from "@/components/products/product-form-dialog";
import { useLocale } from "@/lib/i18n/language-provider";
import { useToast } from "@/lib/toast/toast-provider";
import { formatRiyadhDateTime } from "@/lib/format-datetime";
import { round2, calculateDocumentTotals } from "@/lib/receipts/calculate-totals";
import {
  findSupplierByMobile,
  getSupplierSuggestions,
  normalizeMobile,
} from "@/lib/suppliers/contact";
import type { PurchasePaymentMethodValue } from "@/lib/suppliers/credit-types";
import { cn } from "@/lib/utils";

const LABEL_CLASS = "mb-1.5 block text-[10.5px] font-bold uppercase tracking-wider text-muted-fg";
const CARD_CLASS =
  "overflow-visible border border-border-subtle shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]";

// Purchase receipts default each newly added product line to standard KSA VAT
// (15% of the line subtotal). The amount stays editable, though -- a supplier's
// paper invoice shows a direct VAT amount, which is what gets saved.
const DEFAULT_PURCHASE_VAT_RATE = 15;

function autoVatFor(quantity: string, unitPrice: string): number {
  const lineSubtotal = round2((Number(unitPrice) || 0) * (Number(quantity) || 0));
  return round2((lineSubtotal * DEFAULT_PURCHASE_VAT_RATE) / 100);
}

function matchesDefaultVat(vatAmount: string, quantity: string, unitPrice: string): boolean {
  const entered = round2(Number(vatAmount) || 0);
  return Math.abs(entered - autoVatFor(quantity, unitPrice)) < 0.005;
}

export interface SupplierReceiptFormProduct {
  id: string;
  nameEn: string;
  nameAr: string | null;
  sku: string | null;
  barcode: string | null;
  unit: string;
  unitPrice: string;
  vatRate: string | null;
  quantity: string;
  lowStockThreshold: string | null;
}

export interface SupplierReceiptInitialLine {
  productId: string;
  productName: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  vatAmount: string;
}

export interface SupplierReceiptInitial {
  id: string;
  number: number;
  supplierReceiptNumber: string | null;
  supplierId: string;
  supplierName: string;
  supplierVatId: string | null;
  supplierCrNumber: string | null;
  supplierPhone: string | null;
  supplierAddress: string | null;
  purchaseDate: string;
  createdAt: string;
  updatedAt: string;
  paymentMethod: PurchasePaymentMethodValue;
  notes: string | null;
  hasCreditPayments: boolean;
  lines: SupplierReceiptInitialLine[];
}

interface SupplierDraft {
  name: string;
  vatId: string;
  crNumber: string;
  phone: string;
  address: string;
}

interface ReceiptLine {
  key: string;
  productId: string;
  productName: string;
  productNameAr: string | null;
  sku: string | null;
  unit: string;
  quantity: string;
  unitPrice: string;
  vatAmount: string;
  // False means the line follows the default 15% VAT calculation as quantity
  // or price changes; true means the user typed a specific VAT amount.
  vatManual: boolean;
}

type SuggestionField = "name" | "vatId" | "phone";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function fillFromSupplier(supplier: Supplier): SupplierDraft {
  return {
    name: supplier.name,
    vatId: supplier.vatId ?? "",
    crNumber: supplier.crNumber ?? "",
    phone: supplier.phone ?? "",
    address: supplier.address ?? "",
  };
}

export function SupplierReceiptForm({
  mode,
  suppliers,
  products: initialProducts,
  initialReceipt,
  presetSupplier,
}: {
  mode: "create" | "edit";
  suppliers: Supplier[];
  products: SupplierReceiptFormProduct[];
  initialReceipt?: SupplierReceiptInitial | null;
  presetSupplier?: Supplier | null;
}) {
  const { dict } = useLocale();
  const receiptsDict = dict.supplierReceipts;
  const { toast } = useToast();
  const router = useRouter();
  const unitOptions = getUnitOptions(dict);

  const [products, setProducts] = useState(initialProducts);

  const [draft, setDraft] = useState<SupplierDraft>(() => {
    if (initialReceipt) {
      return {
        name: initialReceipt.supplierName,
        vatId: initialReceipt.supplierVatId ?? "",
        crNumber: initialReceipt.supplierCrNumber ?? "",
        phone: initialReceipt.supplierPhone ?? "",
        address: initialReceipt.supplierAddress ?? "",
      };
    }
    if (presetSupplier) return fillFromSupplier(presetSupplier);
    return { name: "", vatId: "", crNumber: "", phone: "", address: "" };
  });
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(
    initialReceipt?.supplierId ?? null
  );
  const [openField, setOpenField] = useState<SuggestionField | null>(null);

  const [supplierReceiptNumber, setSupplierReceiptNumber] = useState(
    initialReceipt?.supplierReceiptNumber ?? ""
  );
  const [purchaseDate, setPurchaseDate] = useState(
    initialReceipt?.purchaseDate.slice(0, 10) ?? todayIso()
  );
  const [paymentMethod, setPaymentMethod] = useState<PurchasePaymentMethodValue>(
    initialReceipt?.paymentMethod ?? "CASH"
  );
  const [notes, setNotes] = useState(initialReceipt?.notes ?? "");
  const [lines, setLines] = useState<ReceiptLine[]>(() => {
    if (!initialReceipt) return [];
    return initialReceipt.lines.map((line, index) => {
      const product = initialProducts.find((p) => p.id === line.productId);
      return {
        key: `${line.productId}-${index}`,
        productId: line.productId,
        productName: product?.nameEn ?? line.productName,
        productNameAr: product?.nameAr ?? null,
        sku: product?.sku ?? null,
        unit: line.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        vatAmount: line.vatAmount,
        vatManual: !matchesDefaultVat(line.vatAmount, line.quantity, line.unitPrice),
      };
    });
  });

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateName, setQuickCreateName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Typing in any supplier searchable field searches all three at once
  // (name, VAT ID, and mobile), mirroring the customer form.
  const supplierQuery =
    openField === "name"
      ? draft.name
      : openField === "vatId"
        ? draft.vatId
        : openField === "phone"
          ? draft.phone
          : "";
  const suggestions = useMemo(
    () => getSupplierSuggestions(suppliers, supplierQuery),
    [suppliers, supplierQuery]
  );
  const exactMobileMatch = useMemo(
    () => findSupplierByMobile(suppliers, draft.phone),
    [suppliers, draft.phone]
  );

  function selectSupplier(supplier: Supplier) {
    setDraft(fillFromSupplier(supplier));
    if (mode === "edit") setSelectedSupplierId(supplier.id);
    setOpenField(null);
  }

  function handleSupplierBlur(field: SuggestionField) {
    setTimeout(() => {
      setOpenField((current) => (current === field ? null : current));
    }, 150);
  }

  function handleSupplierKeyDown(e: KeyboardEvent<HTMLInputElement>, field: SuggestionField) {
    if (e.key === "Escape") {
      setOpenField(null);
    } else if (e.key === "Enter" && openField === field && suggestions.length > 0) {
      e.preventDefault();
      selectSupplier(suggestions[0]);
    }
  }

  function renderSuggestions(field: SuggestionField) {
    if (openField !== field || suggestions.length === 0) return null;
    return (
      <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-border-subtle bg-bg-card shadow-[0_4px_16px_rgba(16,44,30,0.12)]">
        {suggestions.map((supplier) => (
          <button
            key={supplier.id}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              selectSupplier(supplier);
            }}
            className="block w-full px-3 py-2 text-start text-sm hover:bg-bg-app"
          >
            <span className="text-heading">{supplier.name}</span>
            {supplier.phone && <span className="text-muted-fg"> — {supplier.phone}</span>}
            {supplier.vatId && <span className="text-muted-fg"> · {supplier.vatId}</span>}
          </button>
        ))}
      </div>
    );
  }

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    return products.filter(
      (p) =>
        p.nameEn.toLowerCase().includes(query) ||
        (p.nameAr ?? "").toLowerCase().includes(query) ||
        (p.sku ?? "").toLowerCase().includes(query) ||
        (p.barcode ?? "").toLowerCase().includes(query)
    );
  }, [products, search]);

  function addProductLine(product: {
    id: string;
    nameEn: string;
    nameAr: string | null;
    sku: string | null;
    unit: string;
  }) {
    setLines((prev) => [
      ...prev,
      {
        key: `${product.id}-${Date.now()}-${prev.length}`,
        productId: product.id,
        productName: product.nameEn,
        productNameAr: product.nameAr,
        sku: product.sku,
        unit: product.unit,
        quantity: "1",
        unitPrice: "",
        vatAmount: "",
        vatManual: false,
      },
    ]);
    setSearch("");
    setSearchOpen(false);
  }

  function openQuickCreate(prefill: string) {
    setQuickCreateName(prefill);
    setSearchOpen(false);
    setQuickCreateOpen(true);
  }

  function handleProductSearch() {
    const query = search.trim().toLowerCase();
    if (!query) return;
    const exact =
      products.find((p) => (p.barcode ?? "").toLowerCase() === query) ??
      products.find((p) => (p.sku ?? "").toLowerCase() === query) ??
      products.find((p) => p.nameEn.toLowerCase() === query);
    if (exact) {
      addProductLine(exact);
      return;
    }
    if (filteredProducts.length === 1) {
      addProductLine(filteredProducts[0]);
      return;
    }
    setSearchOpen(true);
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      handleProductSearch();
    } else if (e.key === "Escape") {
      setSearchOpen(false);
    }
  }

  function handleBarcodeDetected(code: string) {
    const match = products.find((p) => (p.barcode ?? "").toLowerCase() === code.trim().toLowerCase());
    if (match) {
      addProductLine(match);
    } else {
      setSearch(code);
      setSearchOpen(true);
    }
  }

  function updateLine(key: string, patch: Partial<ReceiptLine>) {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((line) => line.key !== key));
  }

  const lineTotals = useMemo(
    () =>
      lines.map((line) => {
        const lineSubtotal = round2((Number(line.unitPrice) || 0) * (Number(line.quantity) || 0));
        const lineVat = line.vatManual
          ? round2(Number(line.vatAmount) || 0)
          : autoVatFor(line.quantity, line.unitPrice);
        return { lineSubtotal, lineVat, lineTotal: round2(lineSubtotal + lineVat) };
      }),
    [lines]
  );

  const { subtotal, vatTotal, grandTotal } = useMemo(
    () => calculateDocumentTotals(lineTotals),
    [lineTotals]
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!draft.name.trim()) {
      setError(receiptsDict.supplierNameRequiredError);
      return;
    }
    if (!normalizeMobile(draft.phone)) {
      setError(receiptsDict.supplierMobileRequiredError);
      return;
    }
    if (lines.length === 0) {
      setError(receiptsDict.addAtLeastOneProduct);
      return;
    }
    for (const [index, line] of lines.entries()) {
      const quantity = Number(line.quantity);
      const unitPrice = Number(line.unitPrice);
      const vatAmount = lineTotals[index].lineVat;
      if (!Number.isFinite(quantity) || quantity <= 0) {
        setError(dict.inventory.invalidQuantity);
        return;
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(vatAmount) || vatAmount < 0) {
        setError(dict.common.somethingWentWrong);
        return;
      }
    }

    const payload: Record<string, unknown> = {
      supplierName: draft.name.trim(),
      supplierVatId: draft.vatId.trim() || null,
      supplierCrNumber: draft.crNumber.trim() || null,
      supplierMobile: draft.phone.trim(),
      supplierAddress: draft.address.trim() || null,
      supplierReceiptNumber: supplierReceiptNumber.trim() || null,
      purchaseDate,
      paymentMethod,
      notes: notes.trim() || null,
      lines: lines.map((line, index) => ({
        productId: line.productId,
        unit: line.unit,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        vatAmount: lineTotals[index].lineVat,
      })),
    };
    if (mode === "edit") {
      payload.supplierId = selectedSupplierId ?? initialReceipt?.supplierId;
    }

    setSaving(true);
    try {
      const response = await fetch(
        mode === "edit" && initialReceipt
          ? `/api/purchase-receipts/${encodeURIComponent(initialReceipt.id)}`
          : "/api/purchase-receipts",
        {
          method: mode === "edit" ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(
          response.status === 409
            ? receiptsDict.editBlockedCreditPayments
            : body?.error ?? dict.common.somethingWentWrong
        );
        return;
      }
      toast.success(mode === "edit" ? receiptsDict.updatedToast : receiptsDict.savedToast);
      router.push("/suppliers/receipts");
      router.refresh();
    } catch {
      setError(dict.common.somethingWentWrong);
    } finally {
      setSaving(false);
    }
  }

  const backLink = (
    <Link
      href="/suppliers/receipts"
      className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-body transition-colors hover:text-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeftIcon className="size-4 rtl:rotate-180" aria-hidden />
      {receiptsDict.backToReceipts}
    </Link>
  );

  if (mode === "edit" && initialReceipt?.hasCreditPayments) {
    return (
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
        {backLink}
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-bold text-heading">
            {receiptsDict.formEditTitle(initialReceipt.number)}
          </h1>
        </div>
        <Card className={CARD_CLASS}>
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <p role="alert" className="max-w-md text-sm text-amber-800">
              {receiptsDict.editBlockedCreditPayments}
            </p>
            <Button asChild variant="outline" size="sm">
              <Link href="/suppliers/receipts">{receiptsDict.backToReceipts}</Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const showProductDropdown = search.trim().length > 0 && searchOpen;
  const normalizedMobile = normalizeMobile(draft.phone);
  const paymentOptions = [
    { value: "CASH", label: receiptsDict.paymentCash },
    { value: "BANK", label: receiptsDict.paymentBank },
    { value: "CREDIT", label: receiptsDict.paymentCredit },
  ] as const satisfies readonly { value: PurchasePaymentMethodValue; label: string }[];

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
      {backLink}

      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold text-heading">
          {mode === "edit" && initialReceipt
            ? receiptsDict.formEditTitle(initialReceipt.number)
            : receiptsDict.formNewTitle}
        </h1>
        {mode === "edit" && initialReceipt && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-fg">
            <span>
              {receiptsDict.createdAt}: {formatRiyadhDateTime(initialReceipt.createdAt)}
            </span>
            <span>
              {receiptsDict.updatedAt}: {formatRiyadhDateTime(initialReceipt.updatedAt)}
            </span>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[4fr_1fr] xl:grid-rows-[auto_auto_1fr]">
          <Card
            className={cn(
              CARD_CLASS,
              "[--card-spacing:13.5px] xl:col-start-1 xl:row-start-1"
            )}
          >
            <CardHeader>
              <CardTitle className="text-heading">{receiptsDict.supplierSectionTitle}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
                <div className="relative xl:col-span-3">
                  <Label className={LABEL_CLASS}>
                    {receiptsDict.supplierName} <span className="text-red-600">*</span>
                  </Label>
                  <Input
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    onFocus={() => setOpenField("name")}
                    onBlur={() => handleSupplierBlur("name")}
                    onKeyDown={(e) => handleSupplierKeyDown(e, "name")}
                    autoComplete="off"
                    aria-required="true"
                  />
                  {renderSuggestions("name")}
                </div>
                <div className="xl:col-span-3">
                  <Label className={LABEL_CLASS}>{receiptsDict.supplierAddress}</Label>
                  <Input
                    value={draft.address}
                    onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                    autoComplete="off"
                  />
                </div>
                <div className="relative xl:col-span-2">
                  <Label className={LABEL_CLASS}>{receiptsDict.supplierVatId}</Label>
                  <Input
                    value={draft.vatId}
                    onChange={(e) => setDraft({ ...draft, vatId: e.target.value })}
                    onFocus={() => setOpenField("vatId")}
                    onBlur={() => handleSupplierBlur("vatId")}
                    onKeyDown={(e) => handleSupplierKeyDown(e, "vatId")}
                    autoComplete="off"
                  />
                  {renderSuggestions("vatId")}
                </div>
                <div className="xl:col-span-2">
                  <Label className={LABEL_CLASS}>{receiptsDict.supplierCrNumber}</Label>
                  <Input
                    value={draft.crNumber}
                    onChange={(e) => setDraft({ ...draft, crNumber: e.target.value })}
                    autoComplete="off"
                  />
                </div>
                <div className="xl:col-span-2">
                  <div className="relative">
                    <Label className={LABEL_CLASS}>
                      {receiptsDict.supplierMobile} <span className="text-red-600">*</span>
                    </Label>
                    <Input
                      value={draft.phone}
                      onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                      onFocus={() => setOpenField("phone")}
                      onBlur={() => handleSupplierBlur("phone")}
                      onKeyDown={(e) => handleSupplierKeyDown(e, "phone")}
                      autoComplete="off"
                      inputMode="tel"
                      aria-required="true"
                    />
                    {renderSuggestions("phone")}
                  </div>
                  {normalizedMobile ? (
                    <p className="mt-1 text-[11px] text-muted-fg">
                      {exactMobileMatch
                        ? receiptsDict.supplierExistingHint(exactMobileMatch.name)
                        : receiptsDict.supplierNewHint}
                    </p>
                  ) : draft.name.trim() ? (
                    <p className="mt-1 text-[11px] text-amber-600">
                      {receiptsDict.supplierMobileRequiredHint}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className={LABEL_CLASS}>{receiptsDict.supplierReceiptNumber}</Label>
                  <Input
                    value={supplierReceiptNumber}
                    onChange={(e) => setSupplierReceiptNumber(e.target.value)}
                    placeholder={receiptsDict.supplierReceiptNumberPlaceholder}
                    autoComplete="off"
                  />
                </div>
                <div>
                  <Label className={LABEL_CLASS}>{receiptsDict.purchaseDate}</Label>
                  <Input
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    required
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card
            className={cn(
              CARD_CLASS,
              "flex flex-col [--card-spacing:18.5px] xl:col-start-1 xl:row-start-2 xl:row-end-4 xl:min-h-0"
            )}
          >
            <CardHeader className="shrink-0">
              <CardTitle className="text-heading">{receiptsDict.itemsTitle}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col space-y-3 xl:min-h-0 xl:flex-1">
              <div className="flex shrink-0 gap-2">
                <div className="relative flex-1">
                  <Input
                    placeholder={receiptsDict.productSearchPlaceholder}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setSearchOpen(true);
                    }}
                    onKeyDown={handleSearchKeyDown}
                    onBlur={() => {
                      setTimeout(() => setSearchOpen(false), 150);
                    }}
                    autoComplete="off"
                  />
                  {showProductDropdown && (
                    <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border-subtle bg-bg-card shadow-[0_4px_16px_rgba(16,44,30,0.12)]">
                      {filteredProducts.length === 0 ? (
                        <div className="flex flex-col gap-2 px-3 py-2.5">
                          <span className="text-sm text-muted-fg">{receiptsDict.searchNoMatches}</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="w-fit"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => openQuickCreate(search.trim())}
                          >
                            {receiptsDict.addMissingProduct(search.trim())}
                          </Button>
                        </div>
                      ) : (
                        filteredProducts.map((product) => (
                          <button
                            key={product.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => addProductLine(product)}
                            className="block w-full px-3 py-2 text-start text-sm hover:bg-bg-app"
                          >
                            <span className="font-mono text-xs text-muted-fg">{product.sku}</span>{" "}
                            <span className="text-heading">{product.nameEn}</span>
                            {product.nameAr && (
                              <span className="text-muted-fg"> · {product.nameAr}</span>
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={dict.barcodeScanner.scanWithCamera}
                  title={dict.barcodeScanner.scanWithCamera}
                  className="shrink-0"
                  onClick={() => setScannerOpen(true)}
                >
                  <Camera className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openQuickCreate("")}
                  className="shrink-0"
                >
                  {receiptsDict.addProductButton}
                </Button>
              </div>

              <div className="hidden overflow-x-auto rounded-lg border border-border-subtle lg:block">
                {lines.length === 0 ? (
                  <p className="flex min-h-[120px] items-center justify-center text-sm text-muted-fg">
                    {receiptsDict.noLinesYet}
                  </p>
                ) : (
                  <Table className="text-[13px] [&_td]:py-1 [&_th]:h-7 [&_input]:h-7">
                    <TableHeader>
                      <TableRow>
                        <TableHead>{dict.documentForm.itemsSection.headers.number}</TableHead>
                        <TableHead>{dict.documentForm.itemsSection.headers.sku}</TableHead>
                        <TableHead>{dict.purchases.columnProduct}</TableHead>
                        <TableHead>{dict.purchases.columnUnit}</TableHead>
                        <TableHead className="text-right">{dict.purchases.columnQty}</TableHead>
                        <TableHead className="text-right">{dict.purchases.columnUnitPrice}</TableHead>
                        <TableHead className="text-right">{dict.purchases.columnSubtotal}</TableHead>
                        <TableHead className="text-right">{dict.purchases.columnVat}</TableHead>
                        <TableHead className="text-right">{dict.purchases.columnTotal}</TableHead>
                        <TableHead className="text-right">{dict.purchases.columnActions}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lines.map((line, index) => {
                        const { lineSubtotal, lineVat, lineTotal } = lineTotals[index];
                        return (
                          <TableRow key={line.key}>
                            <TableCell className="text-muted-fg">{index + 1}</TableCell>
                            <TableCell>
                              <Badge variant="outline" className="font-mono">
                                {line.sku ?? "—"}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <div className="font-medium leading-tight text-heading">
                                {line.productName}
                              </div>
                              {line.productNameAr && (
                                <div className="text-xs leading-tight text-emerald-600 dark:text-emerald-400">
                                  {line.productNameAr}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <select
                                value={line.unit}
                                onChange={(e) => updateLine(line.key, { unit: e.target.value })}
                                className="h-7 rounded-lg border border-input bg-transparent px-2 text-xs"
                                aria-label={dict.purchases.columnUnit}
                              >
                                {unitOptions.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </TableCell>
                            <TableCell className="text-right">
                              <Input
                                type="number"
                                step="0.001"
                                min="0.001"
                                value={line.quantity}
                                onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                                className="w-16 text-right"
                                aria-label={dict.purchases.columnQty}
                              />
                            </TableCell>
                            <TableCell className="text-right">
                              <Input
                                type="number"
                                step="0.001"
                                min="0"
                                value={line.unitPrice}
                                onChange={(e) => updateLine(line.key, { unitPrice: e.target.value })}
                                className="w-20 text-right"
                                aria-label={dict.purchases.columnUnitPrice}
                              />
                            </TableCell>
                            <TableCell className="text-right text-muted-fg tabular-nums">
                              {lineSubtotal.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-right">
                              <Input
                                type="number"
                                step="0.01"
                                min="0"
                                value={line.vatManual ? line.vatAmount : lineVat.toFixed(2)}
                                onFocus={(e) => {
                                  if (!line.vatManual) e.currentTarget.select();
                                }}
                                onChange={(e) =>
                                  updateLine(line.key, {
                                    vatAmount: e.target.value,
                                    vatManual: true,
                                  })
                                }
                                className="w-20 text-right"
                                aria-label={dict.purchases.columnVat}
                              />
                            </TableCell>
                            <TableCell className="text-right font-semibold text-heading tabular-nums">
                              {lineTotal.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-right">
                              <button
                                type="button"
                                aria-label={dict.a11y.removeItem}
                                onClick={() => removeLine(line.key)}
                                className="rounded-md p-1 text-red-600 hover:bg-red-600/10"
                              >
                                <X className="size-4" />
                              </button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>

              <ul className="flex flex-col gap-2 lg:hidden">
                {lines.length === 0 ? (
                  <li className="flex min-h-[80px] items-center justify-center rounded-lg border border-border-subtle text-sm text-muted-fg">
                    {receiptsDict.noLinesYet}
                  </li>
                ) : (
                  lines.map((line, index) => {
                    const { lineSubtotal, lineVat, lineTotal } = lineTotals[index];
                    return (
                      <li key={line.key} className="rounded-lg border border-border-subtle p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-medium text-heading">{line.productName}</div>
                            {line.productNameAr && (
                              <div className="text-xs text-emerald-600 dark:text-emerald-400">
                                {line.productNameAr}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={dict.a11y.removeItem}
                            onClick={() => removeLine(line.key)}
                            className="shrink-0 rounded-md p-1 text-red-600 hover:bg-red-600/10"
                          >
                            <X className="size-4" />
                          </button>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                          <div>
                            <Label className={LABEL_CLASS}>{dict.purchases.columnUnit}</Label>
                            <select
                              value={line.unit}
                              onChange={(e) => updateLine(line.key, { unit: e.target.value })}
                              className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs"
                              aria-label={dict.purchases.columnUnit}
                            >
                              {unitOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <Label className={LABEL_CLASS}>{dict.purchases.columnQty}</Label>
                            <Input
                              type="number"
                              step="0.001"
                              min="0.001"
                              value={line.quantity}
                              onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                            />
                          </div>
                          <div>
                            <Label className={LABEL_CLASS}>{dict.purchases.columnUnitPrice}</Label>
                            <Input
                              type="number"
                              step="0.001"
                              min="0"
                              value={line.unitPrice}
                              onChange={(e) => updateLine(line.key, { unitPrice: e.target.value })}
                            />
                          </div>
                          <div>
                            <Label className={LABEL_CLASS}>{dict.purchases.columnVat}</Label>
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              value={line.vatManual ? line.vatAmount : lineVat.toFixed(2)}
                              onFocus={(e) => {
                                if (!line.vatManual) e.currentTarget.select();
                              }}
                              onChange={(e) =>
                                updateLine(line.key, {
                                  vatAmount: e.target.value,
                                  vatManual: true,
                                })
                              }
                            />
                          </div>
                          <div>
                            <Label className={LABEL_CLASS}>{dict.purchases.columnSubtotal}</Label>
                            <div className="flex h-8 items-center text-sm text-muted-fg tabular-nums">
                              {lineSubtotal.toFixed(2)}
                            </div>
                          </div>
                          <div>
                            <Label className={LABEL_CLASS}>{dict.purchases.columnTotal}</Label>
                            <div className="flex h-8 items-center text-sm font-semibold text-heading tabular-nums">
                              {lineTotal.toFixed(2)}
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })
                )}
              </ul>
            </CardContent>
          </Card>

          <Card
            className={cn(
              CARD_CLASS,
              "flex flex-col [--card-spacing:13.5px] xl:col-start-2 xl:row-start-1"
            )}
          >
            <CardHeader>
              <CardTitle className="text-heading">{receiptsDict.notesTitle}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col">
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                aria-label={receiptsDict.notesTitle}
                className="w-full flex-1 rounded-lg border border-input bg-transparent p-2.5 text-sm"
              />
            </CardContent>
          </Card>

          <Card
            className={cn(
              CARD_CLASS,
              "[--card-spacing:13.5px] xl:col-start-2 xl:row-start-2"
            )}
          >
            <CardHeader>
              <CardTitle className="text-heading">{receiptsDict.paymentSectionTitle}</CardTitle>
            </CardHeader>
            <CardContent>
              <div
                role="group"
                aria-label={receiptsDict.paymentSectionTitle}
                className="grid grid-cols-3 gap-2"
              >
                {paymentOptions.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant={paymentMethod === option.value ? "primary" : "outline"}
                    aria-pressed={paymentMethod === option.value}
                    className="w-full"
                    onClick={() => setPaymentMethod(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="xl:col-start-2 xl:row-start-3 xl:min-h-0">
            <Card className={cn(CARD_CLASS, "[--card-spacing:18.5px]")}>
              <CardHeader>
                <CardTitle className="text-heading">{receiptsDict.totalsTitle}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {error && (
                  <p role="alert" className="text-xs text-red-600">
                    {error}
                  </p>
                )}
                <div className="flex items-baseline justify-between gap-2 text-sm text-body">
                  <span className="min-w-0">{receiptsDict.subtotalLabel}</span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    {subtotal.toFixed(2)} {receiptsDict.currency}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 text-sm text-body">
                  <span className="min-w-0">{receiptsDict.totalVatLabel}</span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    {vatTotal.toFixed(2)} {receiptsDict.currency}
                  </span>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-base font-bold text-heading">
                  <span>{receiptsDict.grandTotalLabel}</span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    {grandTotal.toFixed(2)} {receiptsDict.currency}
                  </span>
                </div>
                <Button type="submit" variant="primary" className="w-full" disabled={saving}>
                  {saving && <Loader2Icon className="size-3.5 animate-spin" />}
                  {saving
                    ? dict.common.savingEllipsis
                    : mode === "edit"
                      ? receiptsDict.saveChanges
                      : receiptsDict.saveReceipt}
                </Button>
                <Button asChild variant="outline" className="w-full">
                  <Link href="/suppliers/receipts">{dict.common.cancel}</Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </form>

      <ProductFormDialog
        open={quickCreateOpen}
        product={null}
        initialName={quickCreateName}
        onOpenChange={setQuickCreateOpen}
        onSaved={(product) => {
          const receiptProduct: SupplierReceiptFormProduct = {
            id: product.id,
            nameEn: product.nameEn,
            nameAr: product.nameAr,
            sku: product.sku,
            barcode: product.barcode,
            unit: product.unit,
            unitPrice: product.unitPrice,
            vatRate: product.vatRate,
            quantity: product.quantity,
            lowStockThreshold: product.lowStockThreshold,
          };
          setProducts((prev) => [...prev, receiptProduct]);
          addProductLine(receiptProduct);
          setQuickCreateOpen(false);
        }}
      />

      <BarcodeScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onDetected={handleBarcodeDetected}
      />
    </div>
  );
}
