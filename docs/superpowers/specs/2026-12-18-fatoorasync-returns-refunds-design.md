# FatooraSync — Product Returns & Refunds — Design Spec

**Status:** Draft — open items resolved, awaiting approval
**Last updated:** 2026-12-18
**Builds on:** `2026-09-02-fatoorasync-credit-note-issuance-design.md` (credit notes already exist and are live) and `2026-09-03-fatoorasync-zatca-signing-engine-design.md` (Phase 2, not yet wired to the live save path).

## 1. Purpose

Credit notes exist today, but they are a bare reversal document: they are created from a small form reached only through a receipt's print preview, they have no reason, no record of how the customer was refunded, no per-line choice about whether goods re-enter stock, and there is no returns register.

This spec turns that into a complete **Return & Refund** flow:

- a cashier/owner can return some or all items on a sales receipt, in one or several visits;
- each returned line can optionally go back into stock (damaged goods are refunded but not restocked);
- every return records why it happened and how the customer got their money back (cash or bank transfer, with an optional transfer reference);
- the return is issued as a ZATCA-compatible credit note (type 381) that chains into the existing invoice-hash sequence and carries all fields Phase 2 e-invoicing will need;
- a new read-only **Returns & Refunds** page lists issued returns.

The live demo at `/demo/returns` shows the intended screen flow; this spec is the source of truth for the real implementation.

## 2. Scope

**In scope (v1):**

- Returns against `SALES_RECEIPT` documents only (no returns against quotations or credit notes).
- Partial and full returns, and multiple returns against the same receipt. Remaining quantities are always derived, never stored.
- Per-line "Return to stock" flag (`DocumentLine.restock`, default `true`). Restocked lines write a `RETURN` stock movement; non-restocked lines still get refunded but do not touch stock.
- Refund ledger: one `Refund` per credit note, equal to the credit note grand total, recorded as paid at issuance. Method `CASH` or `BANK_TRANSFER`; optional bank reference for transfers.
- Required return reason (preset chips + free text).
- Audit: `createdByUserId` on the credit note and on the refund.
- Idempotent credit-note creation (`idempotencyKey`) so double-clicks or retries cannot issue two returns.
- Extended return form with live totals, validation, responsive layout, English/Arabic i18n.
- Updated thermal/A4/PDF credit-note printouts showing original receipt, reason, and refund method/reference.
- New `/returns` page: read-only register of issued returns (credit notes).
- Direct **Return items** action on Receipt History rows; rename the **Issue Credit Note** button inside the receipt print preview to **Return items**.
- ZATCA Phase-2-ready data and mapping notes (this repo still writes only the Phase-1 hash chain and QR; the Phase-2 UBL builder lives in the signing-engine worktree).

**Out of scope (deliberately):**

- Starting a return from anywhere other than Receipt History (see §3). `/returns` has **no** "New return" button and no receipt picker.
- Refund workflow states (`PENDING` → `PAID`), partial-payment refunds, split refunds (e.g. half cash/half bank), refund voiding/re-issuing.
- Refunding to the original card/POS terminal or online payment gateways (the app only tracks `CASH` and `CREDIT` sales today; the two real-world refund methods here are cash and bank transfer).
- Editing/deleting receipts or credit notes (unchanged: documents are immutable).
- Offline returns. Credit notes remain online-only; `NumberLease` stays receipt/quotation-only.
- Per-unit serial numbers / lot tracking / expiry dates.
- Wiring the Phase-2 UBL builder into the live ZATCA pipeline (separate signing-engine work).

## 3. Locked product decisions

| Topic | Decision |
| --- | --- |
| Who can return/refund | Any active tenant user (Owner or Cashier), gated by the existing tenant access check. `createdByUserId` records who issued the credit note and who recorded the refund. |
| Entry points | **Only Receipt History** (row action) and the **receipt print preview** button. No standalone creation from `/returns`. |
| Fully returned receipts | Return action is disabled on the row, and the row shows "Fully returned". The receipt's print preview hides/omits the Return button. |
| `/returns` page | Read-only ledger of issued credit notes. Empty state links to Receipt History. |
| Reason | Required, trimmed non-empty, max 200 chars. Four preset chips (Damaged item, Wrong item, Changed mind, Price correction) + free text input sharing one value. |
| Restock | Per-line checkbox, default on. Unchecked = refund still happens, no stock movement. |
| Refund timing | Recorded as paid when the credit note is issued. No pending state in v1. |
| Refund amount | Always equal to the credit note grand total, computed by the server. Client never sends an amount. |
| Refund method | Required: `CASH` or `BANK_TRANSFER`. Bank reference optional, max 120 chars, stored only for `BANK_TRANSFER`. |
| Notes | Optional free text, max 300 chars (same as existing credit-note notes field). |
| Multi-return policy | A receipt can have any number of credit notes until every line has zero remaining quantity or the money cap is reached. |
| Rounding | A line's final return uses residual totals (original totals minus already-credited totals) so the sum of all credits equals the original line exactly. Earlier partials use proportional discount scaling. |
| Money cap | Server rejects any credit note whose grand total would make total credited exceed the original receipt grand total. |
| Idempotency | Client sends an `idempotencyKey` per submission; identical replay returns the existing credit note (HTTP 200); reuse of a key with different details returns 409. |
| Print | Existing print formats (Settings → thermal 80mm / A4) and PDF export are reused; credit notes now print reason, refund method/reference and original receipt number. Print components keep their existing fixed bilingual LTR layout. |

## 4. Navigation & user flow

### 4.1 Receipt History (`/receipts`)

Entry point for every return.

- Each row (desktop table and mobile card list) gets a **Return items** action next to **View**.
  - `hasRemainingReturnable === true` → active button/link to `/receipts/[id]/credit-note`.
  - `hasRemainingReturnable === false` → disabled Return items button with a "Fully returned" badge/label.
- The receipt print preview (`PrintModal`, opened by **View**) shows the existing action button inside the receipt, relabeled **Return items**, when `hasRemainingCreditableLines` is true. It links to the same `/receipts/[id]/credit-note` page.
- The standalone receipt print page (`/receipts/[id]/print`, used after saving a receipt) keeps the same button, relabeled **Return items**.

### 4.2 Return & Refund form (`/receipts/[id]/credit-note`)

This is the modal-free full page that currently holds the basic credit-note form. Rebuilt as follows:

1. **Header**: "Return against Receipt #N", customer name + VAT ID, date, and a back link to Receipt History.
2. **Returns on this receipt** (shown when prior credit notes exist): compact list of each prior credit note — number, date, refunded amount, refund method (+ reference), and the items/quantities returned. This is informational; the line picker below already reflects used quantities.
3. **Items to return**:
   - Lines with `remainingQuantity > 0`: product name, unit, sold / already returned / available quantities, unit price, and a quantity stepper (`−` / editable numeric input / `+`) capped at `remainingQuantity`, plus an **All** shortcut. Step size is 1 for `PIECE` (and non-weight units) and 0.5 for `KG`. The stepper/input rejects > remaining (clamps on input).
   - Per-line refund preview (subtotal + VAT? show line total incl. VAT) computed live using the shared return calculation helper (§6.2), so it matches the server.
   - **Return to stock** checkbox per line, default checked; enabled only while that line has a return quantity > 0.
   - Lines with `remainingQuantity === 0` are shown muted with a "Fully returned" badge and no inputs.
   - Helper note: unchecking "Return to stock" is for damaged/non-resellable items that are still refunded.
   - Desktop: table (`hidden md:block`); mobile: stacked cards (`md:hidden`), matching existing app conventions.
4. **Reason for return**: preset chips + free-text input. Clicking the active chip clears it. `required` semantics; max 200 chars.
5. **Refund method**: two selectable cards with icon + one-line description:
   - Cash — "Hand the refund to the customer at the counter."
   - Bank transfer — "Transfer the refund to the customer's bank account."
   - When Bank transfer is selected, reveal the optional **Transfer reference** input (max 120 chars) with helper text. Switching back to Cash hides and does not submit the reference.
6. **Notes (optional)**: textarea, max 300 chars.
7. **Sticky summary** (right column on desktop, below the form sections on mobile): subtotal, VAT, total refund, inline error (`role="alert"`), submit button labeled `Refund SAR X` with the live total, and a short note that the server recalculates amounts.
8. **Validation on submit (client)**:
   - no line with quantity > 0 → error;
   - any quantity above remaining → error (should be prevented by the stepper, checked again);
   - missing/blank reason → error;
   - missing refund method → cannot happen (Cash default), server still validates.
9. **Submit**: `POST /api/credit-notes` once per mount with a generated idempotency key (§6.4). Button shows saving state and is disabled while in flight. Success (200 replay or 201) redirects to `/credit-notes/[id]/print` for the credit note. If the server returns a validation error, show it inline; if network fails, keep the form state and reuse the same idempotency key on retry.
10. Each step/screen begins at the top of the app `<main>` scroll container.

### 4.3 Credit note print page (`/credit-notes/[id]/print`) and preview modal

- Viewing an issued credit note (from `/returns`, prior returns on the return form, or right after submitting a return) opens the shared `PrintModal` (`kind="credit-note"`) with the fixed footer showing **Print**, **Download** and **Back to Receipt History** without scrolling, matching Receipt History and Quotation History.
- The full page `/credit-notes/[id]/print` remains as a direct-link fallback, and shows a top toolbar with **Back to Receipt History** and **Print** visible without scrolling (hidden when printing).
- Reuses the existing thermal/A4 print components and PDF export.
- Shows credit note number, timestamp (Riyadh time + Hijri date, matching receipts), customer, original receipt number, reason, line items, subtotal/VAT/grand total, refund method (+ reference), notes if present, QR image.
- Works for legacy credit notes created before this feature (missing reason/refund: those lines are simply omitted).
- Print page and `/api/credit-notes/[id]/pdf` read the same extended `getDocumentPrintData`.

### 4.4 Returns & Refunds (`/returns`)

- New nav entry **Returns** (`nav.returns`) linking to `/returns`, visible to all users (Owner and Cashier).
- Server-rendered first page like `/receipts`, with a client component for search/filter/pagination (same pattern as `ReceiptHistoryClient`).
- Lists every `CREDIT_NOTE` document for the tenant, newest first. Columns:
  - Credit note # (opens the credit note preview modal directly on `/returns`)
  - Date
  - Original receipt # + customer (name, VAT ID) — clicking opens the receipt preview modal (`PrintModal kind="receipt"`) directly on the `/returns` page, matching Receipt History's View action
  - Items returned (short summary / count)
  - Refund method (+ bank reference if present)
  - Refunded amount (credit note grand total)
  - Issued by (user email; "—" for legacy notes)
  - Actions: **Open / Print** (opens the same credit note preview modal)
- Filters: date from/to, free-text search (credit note #, receipt #, customer name, customer VAT ID), page pagination (`PAGE_SIZE` from `src/lib/receipts/constants.ts`).
- **No creation controls.** Empty state: "No returns yet" + explanatory text + link/button to Receipt History (`/receipts`).
- Legacy credit notes (no `Refund` row) still appear; method/reference show "—", amount is the credit note grand total.

## 5. Data model

Additive Prisma migration (`npx prisma migrate dev --name returns_and_refunds`). No existing column changes, no backfill required.

```prisma
enum RefundMethod {
  CASH
  BANK_TRANSFER
}

model Refund {
  id              String       @id @default(uuid())
  tenantId        String
  tenant          Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  documentId      String       @unique // one refund per credit note in v1
  document        Document     @relation(fields: [documentId], references: [id], onDelete: Cascade)
  amount          Decimal      @db.Decimal(12, 2)
  method          RefundMethod
  reference       String?
  createdByUserId String
  createdByUser   User         @relation("RefundCreatedBy", fields: [createdByUserId], references: [id])
  createdAt       DateTime     @default(now())

  @@index([tenantId, createdAt])
  @@index([tenantId, method])
}

model Document {
  // ...existing fields...
  reason          String? // required on new credit notes; null on receipts and legacy notes
  idempotencyKey  String? // credit-note creation key; null on receipts/quotations/legacy
  createdByUserId String?
  createdByUser   User?   @relation("DocumentCreatedBy", fields: [createdByUserId], references: [id])
  refund          Refund?

  @@unique([tenantId, idempotencyKey])
  @@index([tenantId, creditNoteOfDocumentId])
  @@index([tenantId, type, createdAt])
}

model DocumentLine {
  // ...existing fields...
  restock Boolean @default(true) // meaningful on CREDIT_NOTE lines
}

model Tenant {
  // ...existing fields...
  refunds Refund[]
}

model User {
  // ...existing fields...
  createdDocuments Document[] @relation("DocumentCreatedBy")
  refunds          Refund[]   @relation("RefundCreatedBy")
}
```

Notes:

- `Refund` is a tenant-scoped model: add `"Refund"` to `TENANT_SCOPED_MODELS` in `src/lib/db/tenant-context.ts`. The POST transaction creates `Refund` with an explicit `tenantId` (nested writes are not auto-injected by `withTenant`; the route uses explicit `tenantId` fields already).
- `Document.idempotencyKey` unique is `[tenantId, idempotencyKey]`; Postgres allows multiple nulls, so receipts/quotations are unaffected.
- Existing credit notes stay valid: nullable `reason`, `createdByUserId`, `idempotencyKey`; no refund row; `restock` defaults true but is ignored because there is no `Refund`. All UI/printing must tolerate these legacy rows.
- One refund per credit note is enforced by `documentId @unique`; amount equals that credit note's `grandTotal`, recorded at issuance.
- `DocumentLine.restock` is written for credit-note lines only; receipts keep the default `true` (unused).

## 6. Core rules & calculations

### 6.1 Remaining quantities (derived, never stored)

For each line of the original `SALES_RECEIPT`:

```
creditedQuantity = sum(credit_note_line.quantity where creditedForLineId = line.id)
remainingQuantity = max(0, round3(line.quantity - creditedQuantity))
```

Same as today's `getCreditableLines`. Restock flags do not affect remaining quantity — all returned units count, whether restocked or not.

### 6.2 Line money math — new shared helper

`calculateCreditNoteLine()` is replaced for return flows by a new pure helper in `src/lib/receipts/calculate-totals.ts`, used by **both** the API and the client form so preview and saved totals are identical:

```ts
interface ReturnLineInput {
  originalQuantity: number;
  unitPrice: number;
  discount: number;            // original total line discount
  vatRate: number;
  originalLineSubtotal: number;
  originalLineVat: number;
  originalLineTotal: number;
  creditedQuantity: number;    // already credited on this line (from all prior credit notes)
  creditedDiscount: number;
  creditedLineSubtotal: number;
  creditedLineVat: number;
  creditedLineTotal: number;
  quantity: number;            // requested in this return
}

interface ReturnLineTotals {
  discount: number;
  lineSubtotal: number;
  lineVat: number;
  lineTotal: number;
}
```

Rules (validate `quantity > 0`, `quantity <= remainingQuantity`; throw/return error otherwise):

- **Final return on a line** (`quantity === round3(originalQuantity - creditedQuantity)`, including a one-shot full-line return):
  - `lineSubtotal = round2(originalLineSubtotal - creditedLineSubtotal)`
  - `lineVat = round2(originalLineVat - creditedLineVat)`
  - `lineTotal = round2(originalLineTotal - creditedLineTotal)`
  - `discount = round2(originalDiscount - creditedDiscount)`
  - This makes the sum of every credit note line exactly equal to the original line; no 1-halala drift.
- **Earlier partial return** (`quantity < remainingQuantity`): use existing proportional logic — `discount = round2(originalDiscount * quantity / originalQuantity)`, then `calculateLine({ unitPrice, quantity, vatRate, discount })`.
- Document totals use `calculateDocumentTotals(lines)` as today.
- Existing `calculateCreditNoteLine` may remain exported for older tests or be reimplemented using the non-final partial branch; all live callers move to the new helper.

### 6.3 Refund amount & money cap

- Server computes the credit note totals from the validated lines; `Refund.amount = credit note grandTotal`; the request never supplies an amount.
- Before creating, the server sums the grand totals of existing credit notes for the original receipt plus the new grand total and rejects with 400 if `round2(existingCredited + newGrand) > round2(Number(original.grandTotal))`. This is a guard against legacy rounding drift or inconsistent data; line-level residual math should satisfy it exactly.

### 6.4 Idempotency (request replay safety)

- The client generates one key per form mount (`crypto.randomUUID()`), sends it as `idempotencyKey` on every submit, and reuses it after a network failure/retry.
- Server, inside the transaction after acquiring the tenant-row lock (§6.5):
  1. Look up `Document` by `{ tenantId, idempotencyKey }` (include `lines` and `refund`).
  2. If found and the stored return matches the request exactly — same `originalDocumentId` (`creditNoteOfDocumentId`), same set of `{ originalLineId, quantity, restock }`, same trimmed `reason`, same refund `method`/`reference`, same trimmed `notes` — do **not** create anything; roll back the transaction (so the number increment is not consumed) and return the existing credit note with **HTTP 200**.
  3. If found but the payload differs (key reused with different details), return **HTTP 409** with an error message; nothing is created.
  4. If not found, proceed normally and return **HTTP 201**.
- The tenant-row lock is taken before the lookup (existing `tenant.update` increment pattern; see §6.5), so concurrent requests with the same key serialize: the first commits, the second sees the row and replays it. If a unique-constraint error still races through, catch it, re-read the existing document, and apply the same replay/conflict comparison.
- A replay never writes stock movements, never advances `nextCreditNoteNumber`, and never changes `lastInvoiceHash`.

### 6.5 Transaction & concurrency

Inside one `prisma.$transaction` (same shape as today's `POST /api/credit-notes`):

1. `txn.tenant.update({ where: { id: tenantId }, data: { nextCreditNoteNumber: { increment: 1 } } })` — row-locks the tenant and returns the assigned number + `lastInvoiceHash`. This serializes all returns (and receipts, which also lock tenant) in this tenant.
2. Idempotency lookup (§6.4); if replay, throw an internal sentinel to roll the transaction back and return the existing record outside.
3. Load the original receipt (`type: SALES_RECEIPT`, tenant-scoped) with lines; 404 if missing/other type.
4. Validate every requested line belongs to the receipt and appears only once per request (duplicate `originalLineId` → 400). Positive finite quantities.
5. Load already-credited line totals/quantities for the original line ids (sum of `lineSubtotal`, `lineVat`, `lineTotal`, `discount`, `quantity` across credit-note lines with `creditedForLineId` in those ids, tenant-scoped).
6. Compute per-line totals with `calculateReturnLine` (§6.2); reject quantity > remaining (400); compute document totals; apply money cap (§6.3).
7. Build the Phase-1 hash (`computeInvoiceHash` with previous hash, uuid, grandTotal, vatTotal, createdAt) and Phase-1 QR (`buildZatcaQrPayload`) exactly as today.
8. Create the `CREDIT_NOTE` document with number, `creditNoteOfDocumentId`, `reason`, `createdByUserId`, `idempotencyKey`, `notes`, hash fields, QR, and nested lines including `restock`, `creditedForLineId`.
9. Create the `Refund` row (`tenantId`, `documentId`, `amount = grandTotal`, `method`, `reference` for bank only, `createdByUserId`).
10. For each line with `restock === true`, call `applyStockMovement(txn, { tenantId, productId, type: "RETURN", quantityDelta: quantity, createdByUserId, documentId })`. Lines with `restock === false` write no stock movement and do not change `Product.quantity`.
11. Update `tenant.lastInvoiceHash = invoiceHash`.
12. Commit.

### 6.6 Hash chain, QR, numbering

Unchanged from the existing credit-note issuance: one continuous `lastInvoiceHash` chain across receipts and credit notes; credit notes get a Phase-1 QR; numbering uses `nextCreditNoteNumber`. `reason`, refund method, and restock flags do not alter the Phase-1 hash inputs.

## 7. API contracts

### 7.1 `GET /api/receipts/[id]/creditable-lines` (extended)

Existing tenant-scoped endpoint, any signed-in user with tenant access; 404 if not a `SALES_RECEIPT` of this tenant. Response grows to include everything the return form needs for live totals and the prior-returns panel:

```ts
interface CreditableLinesResponse {
  documentId: string;
  documentNumber: number;
  customer: { name: string; vatId: string | null };
  createdAt: string;
  originalGrandTotal: number;
  alreadyCreditedTotal: number;
  remainingRefundable: number;
  hasRemainingCreditableLines: boolean;
  priorReturns: {
    id: string;
    number: number;
    createdAt: string;
    grandTotal: number;
    reason: string | null;
    refund: { method: "CASH" | "BANK_TRANSFER"; reference: string | null } | null; // null for legacy notes
    lines: { originalLineId: string; productName: string; quantity: number }[];
  }[];
  lines: {
    id: string;
    productName: string;
    unit: "PIECE" | "KG" | "BOX" | "CARTON" | "LITER" | "DOZEN"; // from Product.unit
    quantity: number;
    unitPrice: number;
    discount: number;
    vatRate: number;
    originalLineSubtotal: number;
    originalLineVat: number;
    originalLineTotal: number;
    creditedQuantity: number;
    creditedDiscount: number;
    creditedLineSubtotal: number;
    creditedLineVat: number;
    creditedLineTotal: number;
    remainingQuantity: number;
  }[];
}
```

`getCreditableLines(tenantId, documentId)` in `src/lib/receipts/creditable-lines.ts` is extended to gather these values (still `withTenant`). Legacy credit notes have no refund/reason and surface as `null`s.

### 7.2 `POST /api/credit-notes` (extended)

Request:

```json
{
  "originalDocumentId": "uuid",
  "idempotencyKey": "uuid",
  "lines": [{ "originalLineId": "uuid", "quantity": 2, "restock": true }],
  "reason": "Damaged item",
  "refund": { "method": "BANK_TRANSFER", "reference": "TRX-88213" },
  "notes": "optional"
}
```

Validation (400 unless noted):

- Auth required (401); `assertTenantAccess` gate as existing (403/billing block as returned).
- `originalDocumentId` required; receipt must exist and be this tenant's `SALES_RECEIPT` (404 otherwise).
- `idempotencyKey` required non-empty string, max 100 chars.
- `lines` non-empty array; unique `originalLineId` per request; each `quantity` positive finite number; `restock` boolean if provided, defaults to `true`.
- `reason` trimmed non-empty, max 200 chars.
- `refund` required; `refund.method` ∈ `CASH | BANK_TRANSFER`; `reference` optional trimmed string max 120 chars, kept only when method is `BANK_TRANSFER` (ignored for `CASH`).
- `notes` optional trimmed string max 300 chars (empty → null).
- No amounts accepted from the client.

Responses:

- **201** — created:
  ```json
  {
    "id": "uuid",
    "number": 8,
    "grandTotal": "98.90",
    "subtotal": "86.00",
    "vatTotal": "12.90",
    "reason": "Damaged item",
    "refund": { "amount": "98.90", "method": "BANK_TRANSFER", "reference": "TRX-88213" },
    "lines": [{ "...": "created line fields including restock" }]
  }
  ```
- **200** — idempotent replay of an identical request: same body as 201 for the existing credit note.
- **409** — `idempotencyKey` already used by a credit note with different details.
- **400** — validation, over-return, money cap, duplicate line ids.
- **404** — receipt not found / wrong type / other tenant.
- **401** — no session.

### 7.3 `GET /api/credit-notes` (new list endpoint for `/returns`)

Tenant-scoped; any signed-in user with tenant access.

- Query params: `page`, `search` (credit note #, receipt #, customer name/VAT ID; reuse receipt history's number-safe parsing), `dateFrom`, `dateTo`.
- Response:
  ```ts
  interface CreditNotesResponse {
    returns: {
      id: string;
      number: number;
      createdAt: string;
      grandTotal: string;
      reason: string | null;
      originalReceipt: { id: string; number: number; customerName: string; customerVatId: string | null };
      refund: { method: "CASH" | "BANK_TRANSFER"; reference: string | null } | null; // null legacy
      lines: { productName: string; quantity: string }[];
      issuedByEmail: string | null;
    }[];
    total: number;
    page: number;
    pageSize: number;
  }
  ```
- Newest first; `withTenant`; includes legacy credit notes (`refund`/`issuedByEmail` null).

### 7.4 Receipt history data (`GET /api/receipts` + `/receipts` page)

- Add `hasRemainingReturnable: boolean` (and optionally `remainingRefundable: string` if useful) to each receipt row.
- New helper `getReceiptReturnStatuses(tenantId, receiptIds)` (in `src/lib/receipts/creditable-lines.ts` or a sibling `receipt-return-status.ts`):
  - fetch original `DocumentLine` ids/quantities for those receipts;
  - sum credit-note line quantities grouped by `creditedForLineId`;
  - `hasRemainingReturnable = any line has round3(quantity - creditedQuantity) > 0`.
  - Two bounded queries per page, no N+1.
- Used by both the server-rendered `/receipts` first page and the `GET /api/receipts` paginated/filter responses. Receipts with no lines or all lines fully credited return `false`.

### 7.5 Receipt print data (`GET /api/receipts/[id]/print-data`) & `getDocumentPrintData`

- `getDocumentPrintData(tenantId, id, type)` includes `creditNoteOf` (at least `number`, `uuid`) and `refund` for credit notes; existing `customer` and `lines` stay.
- Receipt print-data API response adds `hasRemainingCreditableLines` so `PrintModal` can pass it through to `ReceiptPrintThermal`/`ReceiptPrintA4` and show the **Return items** button in the preview.
- Credit-note print page and PDF route pass the extended document (including `creditNoteOf` number) to the print/PDF components.

## 8. Pages, components & files

**New**

- `src/app/(app)/returns/page.tsx` — server page: auth, fetch initial `getCreditNotesList` page (or call shared query helper), render `ReturnsClient`.
- `src/components/returns/returns-client.tsx` — search/date filters, desktop table (`hidden md:block`) and mobile cards, pagination, empty state with link to `/receipts`, links to `/credit-notes/[id]/print`, and the original-receipt link opening `PrintModal kind="receipt"` on the same page.
- `src/lib/receipts/returns.ts` (or similar) — tenant-scoped `listCreditNotes` / `getCreditNoteById` shared helpers used by API + pages.
- `src/lib/receipts/return-summary.ts` (optional) — `getReceiptReturnStatuses`.

**Changed**

- `prisma/schema.prisma` + generated migration; `src/lib/db/tenant-context.ts` (`Refund`).
- `src/lib/receipts/calculate-totals.ts` — `calculateReturnLine` (and tests in `calculate-totals.test.ts`).
- `src/lib/receipts/creditable-lines.ts` — extended result (§7.1) + return-status helper.
- `src/lib/receipts/get-print-data.ts` — include `creditNoteOf`, `refund`.
- `src/app/api/credit-notes/route.ts` — extended POST + new GET.
- `src/app/api/receipts/route.ts` — `hasRemainingReturnable` in GET; `src/app/(app)/receipts/page.tsx` initial rows.
- `src/app/api/receipts/[id]/print-data/route.ts` — `hasRemainingCreditableLines`; `src/components/documents/print-modal.tsx` — pass it through.
- `src/components/receipts/receipt-history-client.tsx` — Return action + Fully returned state (desktop and mobile).
- `src/components/receipts/credit-note-form.tsx` — full rebuild per §4.2 (or split into `return-form.tsx` + subcomponents). Uses extended `CreditableLinesResponse` passed from `src/app/(app)/receipts/[id]/credit-note/page.tsx`.
- `src/components/receipts/receipt-print-thermal.tsx`, `receipt-print-a4.tsx`, `src/lib/receipts/receipt-pdf.ts(x)`, `receipt-pdf-a4.ts(x)` — credit-note extras: original receipt #, reason, refund method/reference; tolerate missing fields on legacy notes.
- `src/components/receipts/issue-credit-note-button.tsx` — label from dictionary ("Return items").
- `src/components/shell/nav-items.ts` + dictionary `nav` — add `returns`.
- `src/lib/i18n/dictionaries/dictionary.types.ts`, `en.ts`, `ar.ts` — all new strings under `returns`, plus receipt-history button/badge labels and print-chrome relabel; keep full English/Arabic parity.

All new UI copy goes through the existing dictionary/`useLocale()` system. Print components keep their hardcoded bilingual AR/EN labels as they do today.

## 9. ZATCA Phase-2 readiness

This feature ships on Phase 1 behavior (hash chain + Phase-1 QR, unchanged). It stores everything the Phase-2 UBL builder needs later:

- `Document.creditNoteOfDocumentId` links the credit note to the original receipt (which has `number` and `uuid`).
- `Document.reason` holds the required reason for issuance.
- `Refund.method` distinguishes cash vs bank transfer.
- `Document.createdAt`, `uuid`, `invoiceHash`, `previousInvoiceHash` continue to support the chain and ICV/PIH.

Phase-2 work (in the signing-engine branch, not this repo change) must then:

- For credit notes (`InvoiceTypeCode` 381, `SIMPLIFIED_CREDIT_NOTE`/`STANDARD_CREDIT_NOTE`), emit `cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID` with the original receipt number (BR-KSA-56 requires the billing reference ID; the original receipt UUID is available for reference as well). The current builder in `.claude/worktrees/zatca-signing-engine/src/lib/zatca/ubl-invoice-xml.ts` does not emit `cac:BillingReference` yet.
- Map `Document.reason` into the KSA-10 reason-for-issuance element. The current builder writes free-text `cbc:AllowanceChargeReason` inside `cac:AllowanceCharge`; the standard targets `cbc:AllowanceChargeReasonCode` for KSA-10. Phase-2 needs a stable mapping from the preset reasons (and an "other" fallback for free-text reasons) to valid codes.
- Drive `cac:PaymentMeans/cbc:PaymentMeansCode` from the refund method instead of the hardcoded `"10"` (UNTDID 4461 subset: `10` = cash, `42` = payment to bank account), falling back to cash when no refund row exists (legacy credit notes).
- Keep Phase-1 QR/hash behavior untouched until the Phase-2 pipeline is explicitly switched on.

## 10. Testing

Follow existing TDD conventions (vitest; route tests mock `auth`/Prisma like `src/app/api/credit-notes/route.test.ts` once added, receipts tests, etc.).

**Pure calculation tests (`calculate-totals.test.ts`):**

- final return uses residual totals (e.g. 4 × 22.50 with 10.00 line discount: first credit 1 → 23.00; final credit 3 → 69.00; sum = original 92.00);
- multiple partial returns summing to the original line with no 1-halala drift;
- non-final partial uses proportional discount scaling;
- invalid quantities (≤ 0, > remaining) rejected by helper/input validation;
- worked protein/kg fractional quantities (2.5 KG, 0.5 returns).

**Route tests — `POST /api/credit-notes`:**

- creates credit note + refund + `RETURN` movements only for restock-true lines, with `createdByUserId` on both; stock unchanged for restock-false lines; refund amount equals grand total; bank reference stored for bank transfer and dropped for cash;
- persists `reason`, `notes`, `idempotencyKey`, per-line `restock`;
- rejects missing/blank reason, missing/invalid refund method, missing lines, duplicate line ids, quantity over remaining, non-receipt/wrong-tenant receipt, money cap;
- idempotent identical replay returns 200 with existing document and does not consume a number, advance the hash chain, create stock movements, or create a second refund;
- same key with different details returns 409;
- hash chain continuity with a receipt and between credit notes; Phase-1 QR still generated;
- concurrent over-return race is still rejected (tenant lock);
- permissions: cashier and owner both allowed; billing-blocked tenant behaves as existing routes.

**Route tests — reads:**

- `GET /api/receipts/[id]/creditable-lines`: extended fields (unit, original/credited line totals, prior returns, remaining refundable) for partial and fully returned receipts; legacy credit note yields `refund: null`; wrong tenant/type 404.
- `GET /api/receipts`: `hasRemainingReturnable` true/false across fresh, partially returned, fully returned receipts.
- `GET /api/credit-notes`: tenant isolation, pagination, search by credit note #/receipt #/customer, date filters, legacy credit notes included with null refund/issuedBy.
- `getDocumentPrintData` credit note includes `creditNoteOf` and `refund`.
- Dictionary parity test passes with all new keys (en/ar identical paths, non-empty).

**Manual/verification:**

- `npm run typecheck`, `npx eslint` on touched files, vitest suites, `npm run build`.
- Local run: Receipt History → Return → partial return with damaged/not-restocked line + bank transfer reference → credit note print → back to Receipt History shows updated remaining / Fully returned when exhausted; `/returns` lists and reprints; Arabic RTL and mobile layout; legacy credit notes display safely.

## 11. Rollout

- One additive migration and one app deploy; no data backfill.
- Existing credit notes remain viewable/printable and appear in `/returns` with empty refund/reason where not recorded.
- No feature flag: the return UI, APIs, and `/returns` page ship together.

## 12. Resolved during review

- **Original-receipt link on `/returns`**: opens the receipt preview modal (`PrintModal kind="receipt"`) directly on the `/returns` page.
- **Button wording**: **"Return items"** everywhere — Receipt History row action, receipt print preview button, and the return page title/action.
- **Credit note preview modal**: Clicking a credit note on `/returns` (or a prior return on the return form, or submitting a return) opens a `PrintModal` (`kind="credit-note"`) like receipts/quotations, with Print, Download and Back to Receipt History always visible in the footer; standalone `/credit-notes/[id]/print` shows a top toolbar with Print and Back to Receipt History.
