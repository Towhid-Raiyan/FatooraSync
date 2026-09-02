# FatooraSync — ZATCA Phase 2 Signing Engine — Design Spec

**Status:** Approved
**Last updated:** 2026-09-03

## 1. Purpose

FatooraSync's current ZATCA integration is Phase-1 only: `src/lib/zatca/hash-chain.ts` computes a placeholder hash (plain SHA-256 over concatenated fields, not the real algorithm), and `src/lib/zatca/qr-payload.ts` builds a 5-tag QR code with no cryptographic signature. Both are explicitly documented in their own source as stand-ins for "real Phase 2, which needs live ZATCA onboarding."

This spec adds the real thing alongside those placeholders: genuine UBL 2.1 XML generation, the documented C14N11 canonicalization + SHA-256 hash-chain procedure, ECDSA secp256k1 signing, and the full 9-tag Phase-2 QR — grounded directly in ZATCA's own primary sources (now committed to `docs/references/`: the XML Implementation Standard, the Developer Portal Manual, and six real Swagger API specs pulled live from the sandbox on 2026-09-03).

This is the first of two sub-projects under "ZATCA Phase 2." The second — OTP entry, the onboarding pipeline, the live admin-dashboard tracker — depends on this one being done first, since its Compliance Checks step needs a genuinely correct signed sample invoice, not a synthetic stand-in.

## 2. Scope

**In scope:**
- Real UBL 2.1 XML generation for the three document shapes FatooraSync needs to sign: the existing sales receipt (Simplified Tax Invoice), the existing credit note (Simplified Credit Note), and a new **synthetic Standard (B2B) invoice generator** — fake-but-schema-valid data, used only to satisfy the Compliance Checks step's requirement for a Standard-invoice sample. Never exposed as a real product feature; FatooraSync does not issue real B2B/Standard invoices today.
- The real invoice-hash chain procedure (§4 below), replacing the current placeholder in `hash-chain.ts`.
- ECDSA secp256k1 signing of the canonicalized invoice XML, producing an XAdES enveloped signature block.
- A new Phase-2 QR builder adding tags 6-9 (invoice hash, ECDSA signature, ECDSA public key, CA counter-signature) on top of the existing 5 Phase-1 tags.
- Unit test coverage plus one round of real external verification via ZATCA's own Web Based Validator (§6).

**Explicitly out of scope / deliberately deferred:**
- **Private key generation and storage.** This engine takes a private key as a function input; it does not generate or persist one. Where that key comes from (generated during onboarding, stored how, encrypted how) is the onboarding pipeline sub-project's concern, not this one's.
- **CSR generation, OTP handling, the 6 ZATCA API calls, and the admin-dashboard tracker.** All of it — the onboarding pipeline sub-project.
- **Any change to what QR a live tenant's receipts actually render.** `qr-payload.ts` (Phase-1, 5-tag) stays untouched and remains the default for every tenant. The new Phase-2 QR builder is a separate function this spec adds; nothing in this spec wires it into the live receipt/credit-note print path — that wiring is the onboarding pipeline's job, gated on a tenant having actually completed onboarding. This is what keeps "a new client uses the app exactly as it works today until their ZATCA onboarding is done" true by construction, not by a runtime flag someone could get wrong.
- **Live per-invoice Clearance/Reporting submission.** Already deferred in the original ZATCA Phase 2 scoping — a tenant going live and submitting real invoices is its own future project.
- **Real production credentials or a real Developer Portal account for FatooraSync's own testing.** Verification in this spec uses ZATCA's own public, unauthenticated Web Based Validator — no sandbox account needed for this sub-project.

## 3. Document XML generation

`src/lib/zatca/ubl-invoice-xml.ts` builds a UBL 2.1 XML tree via `xmlbuilder2` (new dependency) from FatooraSync's existing `Document`/`DocumentLine`/`Tenant`/`Customer` rows, for three cases:

- **Simplified Tax Invoice** (`DocumentType.SALES_RECEIPT`) — maps from an existing receipt.
- **Simplified Credit Note** (`DocumentType.CREDIT_NOTE`) — maps from an existing credit note, including its `creditNoteOfDocumentId` link (UBL's `BillingReference` to the original invoice).
- **Synthetic Standard Tax Invoice** — not backed by any real `Document` row. A pure function taking a tenant's real seller identity (legal name, VAT number, address — already on `Tenant`) plus hardcoded, schema-valid fake buyer/line data, producing one Standard-invoice XML for the Compliance Checks sample.

Field-level mapping (UBL element paths, KSA business rules like the address/VAT-number format constraints, the `KSA-2` invoice-type-code position semantics) is documented in the now-committed `docs/references/zatca-xml-implementation-standard.pdf`/`.txt` — the implementation plan for this spec works from that primary source directly rather than this spec re-deriving every field. Concrete constraints already confirmed worth calling out because they'll bite in testing if missed:
- Seller address building number: exactly 4 digits (`BR-KSA-37`).
- Seller/buyer VAT registration number: exactly 15 digits, first and last digit `3` (`BR-KSA-39`–`BR-KSA-44`).
- A credit/debit note (`InvoiceTypeCode` 381/383) must carry a reason code (`KSA-10`).
- The QR code (`KSA-14`) and, where present, the cryptographic stamp (`KSA-15`) are mandatory elements with exact required signature-method/ID string values (`urn:oasis:names:specification:ubl:dsig:enveloped:xades`, etc.) — get these strings verbatim from the standard, not approximated.

## 4. Hash chain

`hash-chain.ts`'s existing `computeInvoiceHash()` is the Phase-1 placeholder every current receipt/credit-note save already calls live — unchanged by this spec, same as the existing QR builder (§6). A **new**, separate function, `computeInvoiceHashFromXml()`, implements the real, documented procedure:

1. Remove the `<ext:UBLExtensions>` block from the invoice XML.
2. Remove the `<cac:AdditionalDocumentReference>` block where `<cbc:ID>` = `QR`.
3. Remove the `<cac:Signature>` block.
4. Canonicalize the remaining XML using the **C14N11** standard.
5. SHA-256 hash the canonicalized string to a binary digest.
6. Base64-encode the digest.

The genesis value (a tenant's first-ever Phase-2 invoice) is the **documented constant** `NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==` — the real base64-SHA-256 of the character `"0"` — not the current placeholder's plain `"0"` string. This constant is a hard requirement: ZATCA's own compliance checks validate the first invoice's `previousInvoiceHash` against this exact value.

**No suitable off-the-shelf C14N11 library exists.** `xml-crypto` and `xml-c14n` — the two candidate pure-JS libraries — both explicitly support only the older 2001 C14N and exclusive-C14N variants, not C14N 1.1. Rather than depend on an unverified library for the one step that determines whether every hash matches ZATCA's own computation, `src/lib/zatca/canonicalize-c14n11.ts` implements C14N 1.1 directly, following the W3C spec (https://www.w3.org/TR/xml-c14n11/), and is unit-tested against the W3C's own published C14N 1.1 conformance test vectors — real, external ground truth rather than a hand-derived expectation. `hash-chain.ts` wraps this canonicalizer with the strip-then-canonicalize-then-hash sequence above as one function.

## 5. Signing

`src/lib/zatca/sign-invoice.ts` takes a canonicalized invoice XML string and a private key (secp256k1, PEM-encoded — provided by the caller, not generated here) and produces an XAdES enveloped signature block. No XML-DSig library is used for this either: Node's built-in `crypto` module signs with ECDSA over SHA-256 on the secp256k1 curve natively (`crypto.sign`/`crypto.createSign("SHA256")` against a secp256k1 key — confirmed against the Developer Portal Manual's own `openssl ecparam -name secp256k1` reference), so the module hashes the canonicalized XML, signs the digest, and constructs the `<ds:Signature>`/XAdES `QualifyingProperties` XML block directly via `xmlbuilder2` — its exact required shape (the literal namespace/method-ID strings BR-KSA-28 through BR-KSA-33 mandate) comes straight from the XML Implementation Standard, not a generic library's defaults.

A self-consistency unit test (verify the produced signature against the same public key, entirely locally) is the first correctness gate — before any external validation.

## 6. Phase-2 QR

`src/lib/zatca/qr-payload-phase2.ts` exports a new function (not a modification of the existing `buildZatcaQrPayload`) that takes the existing 5 Phase-1 fields plus the invoice hash, the ECDSA signature, the ECDSA public key, and the CA's counter-signature over the seller's cryptographic stamp, and produces the full 9-tag TLV-encoded, base64 QR payload — same TLV encoding scheme as the existing Phase-1 builder, just four more tags appended in order.

This function is built and unit-tested in this spec but **not called from any live code path** — nothing in this sub-project changes what QR a receipt or credit note actually renders. That wiring belongs to the onboarding pipeline sub-project, once it can determine per-tenant whether onboarding has completed.

## 7. Testing

TDD throughout, matching project convention:
- `ubl-invoice-xml.test.ts` — asserts the generated XML for all three document shapes contains the required elements/values (seller VAT number format, building number format, invoice type code, etc.) per the BR-KSA rules cited in §3.
- `canonicalize-c14n11.test.ts` — asserts the canonicalizer's output matches the W3C's own published C14N 1.1 conformance test vectors.
- `hash-chain.test.ts` — extended (existing `computeInvoiceHash` tests untouched) with coverage for the new `computeInvoiceHashFromXml`, including a literal assertion that its genesis-value constant matches the documented base64-SHA-256 of `"0"`.
- `sign-invoice.test.ts` — asserts a produced signature verifies against its own public key locally (Node's `crypto.verify`), and that tampering with the signed XML afterward fails verification.
- `qr-payload-phase2.test.ts` — asserts correct TLV tag ordering/encoding for all 9 tags, mirroring the existing Phase-1 QR test's structure.

**External verification (not a unit test, a one-time build-verification step):** once the generator produces a real signed sample invoice (using a locally-generated test secp256k1 keypair — not a real ZATCA-issued one, since this sub-project doesn't touch onboarding), upload it to ZATCA's **Web Based Validator for Non-Technical Users** (`https://sandbox.zatca.gov.sa`, no login required) via browser automation, and confirm it returns a genuine pass with no structural/XSD/business-rule errors. This is real, external ground truth from ZATCA's own tooling, not just this codebase's tests agreeing with its own understanding of the spec.

## 8. Dependencies

One new npm dependency: `xmlbuilder2` (UBL XML tree construction, and the XAdES signature block's own construction). Canonicalization (C14N11) and signing (ECDSA secp256k1) are both hand-built on top of Node's built-in `crypto` module and `xmlbuilder2` — see §4 and §5 for why no existing library covers this correctly.
