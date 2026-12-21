# Customer Credit Profile — Brainstorm, Prototype & Approval Record

> **Status:** IMPLEMENTED & COMMITTED — Phases 1–4 completed 2026-12-20/21; commit `78e3082` on `main`; verified in §10.
> **Date:** 2026-12-20 (updated 2026-12-21)
> **Repo:** `D:\Project\FatooraSync` (`main`, base commit `6ede32e`)
> **Interactive prototype:** `C:\Users\Towhidul Alam\Documents\Default Project\customer-credit-profile-demo.html`
> **Resume rule:** Read §10 first for verification results and remaining release steps (commit + deploy migration).

---

## 1. What is already done

### 1.1 Receipt-history payment badge (production code)

Each receipt total in receipt history now shows a compact badge beside it:

- `CASH` → green **Cash** badge
- `BANK` → blue **Bank** badge
- `CREDIT` → amber **Credit** badge
- `null` (legacy receipts created before payment methods existed) → no badge

This works in both the desktop table and the mobile receipt list.

**Files changed (uncommitted in the working tree):**

- `src/app/api/receipts/route.ts` — `GET /api/receipts` selects and returns `paymentMethod`.
- `src/app/(app)/receipts/page.tsx` — server-side initial receipt history selects and passes `paymentMethod`.
- `src/components/receipts/receipt-history-client.tsx` — adds `paymentMethod` to `ReceiptRow`, maps labels from the existing EN/AR dictionaries, and renders the badge beside the total in both layouts.
- `src/app/api/receipts/route.test.ts` — extended the history test to assert `paymentMethod` is returned for every receipt.

**Verification:** typecheck, ESLint, targeted receipts-route tests (52 passed), and the full `npm test` suite (515 passed, 3 skipped) all pass. Details are in §10.

### 1.2 Interactive customer-credit prototype (not production code)

The prototype at the path above is self-contained HTML/CSS/JS and touches no real data. It currently demonstrates:

- The customer table keeps the existing columns and actions: Name, VAT ID, CR Number, Phone, Address, Edit, Delete, plus search, Show inactive, and Add customer. No credit column, avatar, badge, or chevron was added to the table.
- Clicking a customer row opens that customer's profile. Edit/Delete stop propagation and leave the existing dialog behavior alone (the prototype shows a placeholder toast).
- Inactive customers appear only when Show inactive is checked; mobile uses the same card-style customer list as the real app.
- Customer profile: header/contact details, Edit customer, Record payment, Total purchases, Outstanding credit, Paid to date, Last purchase, purchase history with payment badges, Credit balance card with progress, and a Credit activity timeline.
- Record payment dialog: amount prefilled with the 700 SAR partial example, Full balance / Half quick buttons, Cash / Bank transfer, optional reference/note, a **Generate payment receipt** checkbox, live "Payment / Remaining after payment" preview, and inline validation for zero and overpayment.
- Partial payment: 1,350 − 700 → 650 remaining, balance/status/timeline update.
- Full payment: remaining 650 → 0, status becomes Cleared, Record payment is disabled, and the progress bar reaches 100%.
- Optional payment receipt: checked generates `CP-0004` and stores a snapshot; unchecked records the payment and the timeline shows "No payment receipt generated". Stored receipts can be reopened from the timeline with "View payment receipt CP-0004".
- Receipt history view shows the new payment-method badges beside totals.
- Mobile: customer cards, profile, purchase history (Items column hidden, no horizontal scroll), and payment modal were checked at a 390 px iframe viewport.
- Search, Show inactive, Edit/Delete click isolation, receipt links, and user-note HTML escaping were exercised in the browser console with no errors.

The prototype is intentionally English-only and in-memory; it has no backend.

### 1.3 Working-tree hygiene

Pre-existing changes that are **not** part of this task and must not be staged or committed:

- Modified `docs/superpowers/specs/2026-09-03-fatoorasync-zatca-signing-engine-design.md`
- Untracked `.claude/skills/`, `.playwright-mcp/`, and `docs/references/zatca-*`

---

## 2. Requirements captured from the brief

1. Receipt history visibly identifies each receipt as Cash, Bank, or Credit beside its total.
2. Customer table stays as-is: name, VAT ID, CR number, phone, address, Edit, Delete.
3. Clicking a customer opens a customer profile window/page.
4. Profile shows all customer receipts, total credit remaining, and credit payment history.
5. User can record a partial or full credit payment. Example: 1,000 credit, pay 700, remaining 300.
6. A payment receipt can optionally be generated and is retained in the record.
7. Full payment reduces remaining credit to zero.
8. UI is efficient, smart, and follows strong UX practices.
9. Preserve existing customer-table behavior and returns/refunds behavior.

---

## 3. Proposed UX flow

### 3.1 Customers page → profile

- Use a dedicated route: **`/customers/[id]`**. It is linkable, refresh-safe, back-button friendly, works on mobile, and avoids sheet-vs-dialog focus complexity.
- Preserve the table's exact appearance. Make the customer name a real link (with a row-covering hit area) so keyboard, screen readers, Ctrl/Cmd-click, and mobile taps all work natively. Keep the actions cell above that hit area so Edit/Delete do not navigate.
- The system **Walk-in Customer** row stays non-clickable (it has no personal credit profile).
- Returning to `/customers` should restore list filters if practical via URL query state; this is a UX nicety, not a blocker.

### 3.2 Profile header and summary

- Back link, avatar initials, customer name, Active/Inactive badge, credit-status badge (`Credit customer` / `Credit cleared`).
- Mobile, VAT ID, CR number, address.
- Actions: **Edit customer** (reuses existing form dialog) and **Record payment** (primary; disabled when outstanding is zero).
- Summary cards: Total purchases (count and sum of all receipts), **Outstanding credit** (accent), Paid to date (recorded credit payments), Last purchase (date and receipt number).

### 3.3 Purchase history

- All receipts for the customer, newest first: receipt number, date, item count, total, payment badge.
- Credit receipts also show their own remaining balance once a payment is partially allocated to them.
- Paginate (or "Load more") when there are more than the initial page.
- Clicking a receipt opens the existing receipt print/preview modal or page.

### 3.4 Credit balance and activity

- Credit balance card: big remaining amount, progress bar (payments ÷ credit sales), split totals, Record payment button, short hint that payments apply to the oldest open credit first.
- When remaining reaches 0: `Cleared` badge, disabled "No outstanding credit" button, 100% bar.
- Credit activity timeline, newest first: credit sales (+) and payments (−), reference/note, running balance after each event, and "View payment receipt CP-XXXX" for payments with a generated receipt (or "No payment receipt generated").

### 3.5 Record payment dialog

- Header: customer name + mobile.
- Outstanding balance callout.
- Amount input: numeric, SAR suffix, default **full outstanding selected for replacement** in production (the prototype prefills 700 only so the partial example is one click); quick buttons **Full balance** and **Half**.
- Method: segmented Cash / Bank transfer.
- Optional reference/note (max 200 chars; stored and printed when present).
- Checkbox **Generate payment receipt** (default checked): "Kept in the payment record so it can be viewed and printed later."
- Live preview: Payment and Remaining after payment.
- Inline validation: amount > 0, at most 2 decimals, amount ≤ current outstanding; server errors shown inline.
- Submit: "Record & generate receipt" or "Record payment" depending on the checkbox. Button disabled while the request is in flight.

### 3.6 Payment receipt

- Internal acknowledgement, **not a tax invoice** and not part of the ZATCA invoice hash chain.
- Tenant-scoped sequential number `CP-0001`, `CP-0002`, … allocated only when a receipt is generated.
- Shows customer name / VAT ID / mobile snapshot, payment date, amount received, method, reference/note, remaining balance after payment, total received, and the note "Payment receipt for an outstanding customer balance, not a tax invoice."
- On success with receipt enabled, open the receipt modal with Print and Done. On success without receipt, close and show "Payment recorded".
- Reprinting later uses the stored snapshot, so later customer edits or further payments do not rewrite history.
- Printing uses the existing browser-print approach (same as receipt/credit-note print flows) rather than adding a new PDF pipeline in v1.

---

## 4. Data-model brainstorm

### Option A — Payment rows only, derive balance from customer totals (not recommended)

Add only `CreditPayment`; outstanding = Σ credit receipts − Σ payments.

- Pros: smallest schema and fastest to build.
- Cons: cannot show how much of each receipt is still unpaid, cannot allocate a payment across multiple receipts, hard to audit or extend to adjustments, and any future return/void interaction would be fragile.

### Option B — Payments + allocations (recommended)

Keep `Document` as the source of truth for sales receipts. Add a receivables sub-ledger:

- A credit sale is a non-walk-in `SALES_RECEIPT` with `paymentMethod = CREDIT`. No duplicate "credit sale" row is needed.
- Recording a payment creates a `CreditPayment` and one or more `CreditPaymentAllocation` rows against that customer's open credit receipts, **oldest open first** (`createdAt ASC, number ASC`).
- A payment can settle several receipts; a receipt can receive several partial payments.
- Optional receipt generation stores a `CreditPaymentReceipt` snapshot with a tenant-unique sequential number.

**Invariants**

- `CreditPayment.amount` = Σ its allocations; payment must be > 0 and ≤ current customer outstanding.
- Allocation amounts are > 0, belong to the same tenant and customer, reference a `CREDIT` sales receipt, and never exceed that receipt's remaining balance.
- `Customer outstanding = Σ CREDIT receipt grandTotal − Σ CreditPayment.amount`.
- `Receipt credit remaining = grandTotal − Σ allocations`.
- The two calculations always agree after a successful transaction. No negative balance or unapplied overpayment is stored in v1.

**Illustrative schema (names/fields finalized during implementation)**

```prisma
enum CreditPaymentMethod {
  CASH
  BANK
}

model CreditPayment {
  id              String                 @id @default(uuid())
  tenantId        String
  customerId      String
  amount          Decimal                @db.Decimal(12, 2)
  method          CreditPaymentMethod
  note            String?
  idempotencyKey  String
  createdByUserId String
  createdAt       DateTime               @default(now())

  allocations     CreditPaymentAllocation[]
  receipt         CreditPaymentReceipt?

  @@unique([tenantId, idempotencyKey])
  @@index([tenantId, customerId, createdAt])
}

model CreditPaymentAllocation {
  id         String   @id @default(uuid())
  tenantId   String
  paymentId  String
  documentId String // CREDIT sales receipt
  amount     Decimal  @db.Decimal(12, 2)

  @@unique([paymentId, documentId])
  @@index([tenantId, documentId])
}

model CreditPaymentReceipt {
  id        String   @id @default(uuid())
  tenantId  String
  paymentId String   @unique
  number    Int
  snapshot  Json     // customer, amount, method, reference, remaining, date at issue time
  createdAt DateTime @default(now())

  @@unique([tenantId, number])
}
```

`Tenant` additionally gets `nextCreditPaymentNumber Int @default(1)`. Relations and `onDelete` rules follow existing `Document` / `Refund` conventions: tenant cascade for tenant cleanup, customer deletion still blocked in the API when receipts or credit payments exist.

### Option C — Double-entry credit ledger (overkill for v1)

A `CreditLedgerEntry` table (`CHARGE`, `PAYMENT`, `RETURN`, `ADJUSTMENT`) with derived balances is more flexible for credits, write-offs, and returns. It is also more machinery than the brief needs right now. Option B keeps the same auditability for sales/payments while leaving room to add adjustment entry types later.

---

## 5. Returns / refunds boundary (important decision)

Current behavior in `POST /api/credit-notes`:

- A return creates a `CREDIT_NOTE` document and a `Refund` row for the **full credit-note total**, paid by `CASH` or `BANK_TRANSFER`.
- Stock is restocked per line as before.
- Nothing currently links a return to a customer credit balance.

**Recommended v1 policy (preserves returns/refunds exactly):**

- Credit sales create receivables; recorded credit payments reduce them.
- Credit notes do **not** change the credit balance in v1. They continue to refund cash/bank exactly as today.
- This is financially consistent: if a customer bought 1,000 on credit and later returns 400 for a 400 cash refund, they still owe 1,000 and hold 400 cash; paying that 400 back leaves a net 600 cost for the goods kept.
- The profile does not block or alter any return/refund path, and no existing return/refund test changes.

**Alternative (only if requested, larger scope):** a return against an unpaid credit receipt cancels outstanding credit first and refunds only any excess above the remaining balance. That changes the returns/refunds flow and UI and must be specified separately. It is explicitly out of v1 unless the user approves it.

---

## 6. API and integrity plan

### 6.1 Endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/customers/[id]/profile` | Header + credit summary (outstanding, totals, counts, last purchase) |
| `GET` | `/api/customers/[id]/receipts?page=` | Paginated customer receipts with payment method and credit remaining per receipt |
| `GET` | `/api/customers/[id]/credit-payments?page=` | Paginated credit-payment history with receipt metadata |
| `POST` | `/api/customers/[id]/credit-payments` | Record a payment, allocate it, optionally generate the receipt |
| `GET` | `/api/credit-payments/[id]/receipt` | Stored receipt data (or print page) for reprint |

All routes use `auth()`, tenant access guard (`assertTenantAccess`), and `withTenant()` scoping like existing customer/receipt routes. Same roles as receipt/credit-note creation (OWNER and CASHIER); no new permission split is proposed.

### 6.2 `POST` request

```json
{
  "amount": "700.00",
  "method": "CASH",
  "note": "Month-end settlement",
  "generateReceipt": true,
  "idempotencyKey": "<client-generated UUID>"
}
```

Response includes the payment, allocations, new customer summary, and `receipt` when generated.

### 6.3 Transaction, rounding, concurrency

- Parse money as fixed-point/Decimal, reject more than 2 decimal places, reject non-finite/zero/negative amounts. Rounding must match existing `round2` behavior.
- Inside one Prisma interactive transaction:
  1. Lock the customer row (e.g. `SELECT … FOR UPDATE` or the project's existing tenant-row lock pattern).
  2. Load all open credit receipts oldest-first and compute outstanding.
  3. Reject if amount > outstanding or outstanding is 0.
  4. Allocate oldest-first, creating allocation rows; payment and allocations commit atomically.
  5. If `generateReceipt`, increment `Tenant.nextCreditPaymentNumber`, create the snapshot, and use `CP-${number padded to 4}`.
- Idempotency: unique `(tenantId, idempotencyKey)`. Replaying the same payload returns the original result (200, no duplicate payment); reusing a key with a different payload returns 409. The client keeps the same key if a network retry occurs.
- Offline/PWA: credit payments are online-only in v1. Receipt creation offline is unchanged. A Do-Not-Allow offline queue avoids falsifying balances; revisit later if needed.

### 6.4 Eligibility and edge cases

- **Walk-in credit:** `POST /api/receipts` currently allows `CREDIT` on the walk-in customer. Recommendation: require an identified customer (name + mobile, therefore non-walk-in) for `CREDIT`; reject with a clear validation error and update the UI. This changes one existing test that saves walk-in CREDIT receipts. If the user prefers preserving POS behavior, walk-in CREDIT receipts simply stay outside profiles (known untracked debt).
- **Legacy receipts:** `paymentMethod = null` (created before payment selection existed) is never guessed to be credit and is excluded from outstanding. Only explicit `CREDIT` receipts count.
- **Inactive customers:** profile remains reachable via Show inactive; recording a settlement payment should still be allowed. Walk-in rows cannot open a profile.
- **Customer delete:** existing guard already blocks customers with receipts; also block if any credit payment exists.
- **Editing customer:** works as before and does not rewrite issued receipt snapshots.
- **No edit/delete of recorded payments in v1:** payments are append-only; a correction/void flow is future work.

---

## 7. UI implementation notes

- Components: `src/app/(app)/customers/[id]/page.tsx` (server) + client profile component(s) under `src/components/customers/`; reuse `Button`, `Badge`, `Card`, `Table`, `Dialog`, `Input`, existing customer edit dialog and print modal patterns.
- Add profile/payment labels to `src/lib/i18n/dictionaries/en.ts`, `ar.ts`, and `dictionary.types.ts`; verify Arabic RTL layout and Eastern Arabic digit formatting via existing formatters.
- Reuse existing payment labels (`dict.documentForm.payment.cash/bank/credit`) for badges so receipt history, profile, and forms stay consistent.
- Keep the customer table markup/behavior intact; add navigation affordance only.
- After recording a payment, update summary, purchase remaining amounts, and timeline from the response (no full-page reload).
- Use `aria-live` for the payment success/error and receipt dialog focus handling consistent with existing dialogs.

---

## 8. Implementation checklist (start only after approval)

### Phase 1 — Schema + domain logic

- [x] Add `CreditPaymentMethod`, `CreditPayment`, `CreditPaymentAllocation`, `CreditPaymentReceipt`, and `Tenant.nextCreditPaymentNumber`.
- [x] Create and apply Prisma migration; regenerate client; update tenant seeding only if needed for the counter default.
- [x] Implement pure allocation/validation helpers in `src/lib/customers/credit.ts` (oldest-first allocation, remaining per receipt, outstanding summary).
- [x] Unit tests: exact 1,000 → pay 700 → 300; multiple receipts oldest-first; exact clearing; overpay/zero/negative/3-decimal rejection; no negative balances; float-precision edge cases.

### Phase 2 — APIs

- [x] Implement profile, receipts, credit-payments GETs, POST payment, and receipt GET/print data.
- [x] Transaction locking + idempotent replay + 409 on key reuse; tenant isolation; walk-in/inactive handling.
- [x] Route tests: auth, summary math, pagination, payment allocation, concurrency/idempotency, receipts optional generation, snapshot stability after customer edit, delete guard, and existing return/refund suite unchanged.

### Phase 3 — Profile UI

- [x] Add `/customers/[id]` server page + client profile.
- [x] Customers table row navigation (name link hit area + actions isolation); walk-in non-clickable.
- [x] Record payment dialog, optional receipt toggle, validation, loading state, receipt modal and reprint from timeline.
- [x] i18n EN/AR + RTL; mobile layout; keyboard/focus behavior.

### Phase 4 — Verification and release

- [x] Component tests / any existing UI test conventions.
- [x] Full `npm test`, `npm run typecheck`, ESLint on changed files, `npm run build`.
- [x] Browser smoke test on desktop + mobile + Arabic.
- [x] Commit only the receipt-badge files and customer-credit feature files (commit `78e3082`); pre-existing unrelated changes left untouched.
- [x] Document migration/deployment step (apply Prisma migration before deploy).

**Deployment step:** before deploying this build, run `npx prisma migrate deploy` against the target database. The migration adds enum `CreditPaymentMethod`, column `Tenant.nextCreditPaymentNumber`, tables `CreditPayment`, `CreditPaymentAllocation`, `CreditPaymentReceipt`, indexes and foreign keys (additive only, no data rewrite). The local `.env` database already reports 24 migrations and up to date.

---

## 9. Decisions needed from you

| # | Question | Recommendation | Your answer |
| --- | --- | --- | --- |
| 1 | Profile navigation | Dedicated `/customers/[id]` page (not a drawer) | |
| 2 | Payment allocation | Oldest open credit receipt first, automatic; show per-receipt remaining | |
| 3 | Returns/refunds | Leave returns/refunds exactly as-is; credit notes do not change credit balance in v1 | |
| 4 | Walk-in credit sales | Require an identified customer (name + mobile) for CREDIT; reject walk-in credit | |
| 5 | Optional payment receipt | Checkbox default ON; `CP-0001` numbering separate from receipts/ZATCA; snapshot stored for reprint | |
| 6 | Amount default in dialog | Full outstanding selected for replacement, with Full/Half buttons (prototype prefill of 700 is demo-only) | |
| 7 | Payment method choices | Cash / Bank transfer only | |
| 8 | Offline | Credit payments online-only in v1 | |

If any recommendation is changed, update this table and the affected sections before Phase 1.

---

## 10. Verification log

| Check | Result |
| --- | --- |
| Typecheck after receipt-history badge (`npm run typecheck`) | Pass |
| ESLint on the 4 receipt-history files | Pass |
| Targeted `npx vitest run src/app/api/receipts/route.test.ts` | 52 passed |
| Full `npm test` after receipt-history badge | 515 passed, 3 skipped (70 passed files, 1 skipped) — same baseline as `6ede32e` |
| Prototype browser checks (desktop) | Pass: table columns unchanged, row opens profile, partial/full payments, optional receipt on/off, stored receipt reprint, return to list, no console errors |
| Prototype mobile checks (390 px iframe) | Pass: customer cards, profile, purchase history without horizontal scroll, payment modal fits; no horizontal overflow on body/profile |
| Code change for customer profile | Implemented 2026-12-20/21 — see rows below |
| Prisma migration `20261220120000_add_customer_credit_ledger` | Applied; `prisma migrate status` reports 24 migrations, database schema up to date |
| Pure helpers `src/lib/customers/credit.test.ts` | Pass (included in full suite); covers 1,000 − 700 → 300, overpay/zero/negative/3-decimal, oldest-first, multi-allocation, form evaluation, half button, CP serial formatting |
| New route suite `src/app/api/customers/[id]/credit-payments/route.test.ts` | 16 passed: auth 401s, walk-in/unknown/cross-tenant 404s, profile summary (credit notes excluded), receipts pagination & badges, request validation, partial 700/full clearing, idempotent replay 200 vs conflict 409, optional receipt on/off, CP-0001..CP-0006 serials only when generated, stored receipt snapshot & immutability after customer edit + later payments, multi-receipt oldest-first allocation, out-of-order receipt numbers, inactive customer payable, payments pagination, delete guard 409, CREDIT sale via `POST /api/receipts` then full settlement, tenant isolation |
| Existing suites updated | `src/app/api/receipts/route.test.ts` CREDIT tests now use an identified customer and assert walk-in/partial-customer CREDIT rejections (`CREDIT_REQUIRES_CUSTOMER`); all other tests unchanged |
| Dictionary parity `dictionary-parity.test.ts` | Pass (EN/AR `customerCredit` + `documentForm.payment` keys) |
| `npx tsc --noEmit` | Pass |
| ESLint on all changed/new TS/TSX files | Pass |
| `npm run build` | Pass; `/customers/[id]` + 4 new API routes built |
| Full `npm test` | 552 passed, 3 skipped (72 passed files, 1 skipped) — no failures |
| Browser smoke (EN desktop, 1190 px) | Pass: client CREDIT guard blocks walk-in save + hint; customer save creates credit profile; row click opens profile; purchase-history row opens existing receipt preview modal; payment dialog defaults full balance selected + receipt ON; overpay inline error; Half 3.16 preview 3.17; partial payment opens stored `CP-0001` receipt modal; payment-history link reopens stored receipt; final payment with receipt OFF clears balance, status `Credit cleared`, disables Record payment buttons, shows "No payment receipt generated"; `/receipts` shows Credit badge on new receipt and no badge on legacy null-method rows; Edit customer dialog prefilled; no console errors |
| Browser smoke (Arabic RTL) | Pass: `<html dir="rtl" lang="ar">`, Arabic labels/badges, no horizontal overflow (scrollWidth 390 = clientWidth 390 in 390 px frame), desktop full-page screenshot reviewed |
| Browser smoke (mobile 390 px via same-origin iframe) | Pass: desktop purchase table wrapper computed `display:none`, mobile card list `display:block` with purchase row, no horizontal overflow |
| Browser smoke side effects | Demo tenant now contains one smoke customer "Smoke Credit Buyer" (0505550101), credit receipt #137 (6.33 SAR, fully settled by 2 payments: 3.16 BANK with stored `CP-0001` and 3.17 CASH without receipt). Clean up manually if the demo dataset must stay pristine; tests use isolated tenants and clean up after themselves. |
| Working tree hygiene | Only receipt-badge files, customer-credit feature files, migration and this plan are intended for commit; unrelated pre-existing modified spec/untracked reference folders are left unstaged |
