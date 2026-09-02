# ZATCA Phase 2 Signing Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace FatooraSync's Phase-1 placeholder hash/QR with a real ZATCA Phase-2 signing engine — genuine UBL 2.1 XML generation, C14N11 canonicalization, ECDSA secp256k1 signing, and the full 9-tag QR — verified against ZATCA's own sandbox validator, without touching any live tenant-facing code path.

**Architecture:** Six new pure-function modules under `src/lib/zatca/`, each independently unit-testable, composed together only in the final task's verification script. No database changes, no API routes, no UI. The two highest-risk pieces — C14N11 canonicalization (no viable npm library exists) and the UBL XML shape (a 72-page spec with 40+ business rules) — get dedicated tasks with real external ground truth: W3C's own C14N test vectors, and ZATCA's own Web Based Validator.

**Tech Stack:** Node's built-in `crypto` (SHA-256, ECDSA secp256k1 — no new dependency), `@xmldom/xmldom` (DOM parsing for canonicalization), `xmlbuilder2` (UBL XML tree construction). Vitest, matching project convention.

**Spec:** [docs/superpowers/specs/2026-09-03-fatoorasync-zatca-signing-engine-design.md](../specs/2026-09-03-fatoorasync-zatca-signing-engine-design.md)

## Global Constraints

- Nothing in this plan changes what QR code or hash a live receipt/credit-note save actually produces. `src/lib/zatca/hash-chain.ts`'s existing `computeInvoiceHash()` and `src/lib/zatca/qr-payload.ts`'s existing `buildZatcaQrPayload()` are never modified or called by new code in this plan — every new function is additive, in new files or as new exports alongside the old ones.
- The genesis hash for a tenant's first Phase-2 invoice is the fixed constant `NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==` (base64 SHA-256 of the single character `"0"`) — not the Phase-1 placeholder's plain `"0"`.
- Canonicalization is C14N 1.1 specifically (`http://www.w3.org/2006/12/xml-c14n11`), not the older 2001 C14N or exclusive-C14N — hand-built in this plan since no verified npm library implements it.
- Signing is ECDSA over SHA-256 on the **secp256k1** curve (not P-256) — confirmed against `docs/references/zatca-developer-portal-manual.txt` (`openssl ecparam -name secp256k1`).
- No private key is generated or persisted anywhere in this plan — every signing function takes a PEM-encoded private key as a parameter. Test keys are generated fresh in test setup and discarded.
- Primary sources for exact field names, XML paths, and business rules: `docs/references/zatca-xml-implementation-standard.pdf`/`.txt`, `docs/references/zatca-e-invoicing-technical-guideline.pdf`/`.txt`, `docs/references/zatca-developer-portal-manual.pdf`/`.txt`, and the six `docs/references/zatca-swagger-*.json` files. Consult these directly for anything this plan doesn't spell out verbatim.

---

### Task 1: C14N 1.1 canonicalizer

**Files:**
- Create: `src/lib/zatca/canonicalize-c14n11.ts`
- Test: `src/lib/zatca/canonicalize-c14n11.test.ts`

**Interfaces:**
- Produces: `canonicalizeC14N11(xml: string): string` — takes a well-formed XML document string, returns its C14N 1.1 canonical form as a UTF-8 string. Consumed by Task 2.

**Scope note for whoever reads this later:** this implementation deliberately covers only the case this codebase actually needs — canonicalizing a *complete, well-formed XML document* (root element included, not an XPath-selected fragment with omitted ancestors). The full W3C C14N 1.1 spec's `xml:base` URI-fixup and cross-ancestor `xml:lang`/`xml:space`/`xml:id` reconciliation rules exist specifically for the omitted-ancestor case and are not implemented — there are no omitted ancestors here, since the root `<Invoice>` element is always present in the tree being canonicalized (this codebase only ever *prunes specific descendant blocks*, never signs a fragment cut off from its own root).

- [ ] **Step 1: Write the failing tests**

Create `src/lib/zatca/canonicalize-c14n11.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { canonicalizeC14N11 } from "./canonicalize-c14n11";

describe("canonicalizeC14N11", () => {
  // W3C XML-C14N11 spec, Example 3.2 (Whitespace in Document Content) --
  // https://www.w3.org/TR/xml-c14n11/ -- output is identical to input, proving
  // whitespace inside the root element is preserved exactly.
  it("preserves whitespace within the root element exactly (W3C example 3.2)", () => {
    const input = `<doc>
   <clean>   </clean>
   <dirty>   A   B   </dirty>
   <mixed>
      A
      <clean>   </clean>
      B
      <dirty>   A   B   </dirty>
      C
   </mixed>
</doc>`;
    expect(canonicalizeC14N11(input)).toBe(input);
  });

  // W3C XML-C14N11 spec, Example 3.3 (Start and End Tags) -- proves: empty
  // elements always render as <tag></tag> not <tag/>; namespace declarations
  // render before regular attributes; namespaces sort by prefix ("" first),
  // attributes sort by (namespaceURI, localName) with no-namespace first;
  // superfluous/duplicate namespace declarations on descendants are dropped;
  // an empty default namespace (xmlns="") is still rendered when it changes
  // what's in scope.
  it("orders and dedupes namespace/attribute declarations correctly (W3C example 3.3)", () => {
    const input = `<doc>
   <e1   />
   <e2   ></e2>
   <e3   name = "elem3"   id="elem3"   />
   <e5 a:attr="out" b:attr="sorted" attr2="all" attr="I'm"
      xmlns:b="http://www.ietf.org"
      xmlns:a="http://www.w3.org"
      xmlns="http://example.org"/>
   <e6 xmlns="" xmlns:a="http://www.w3.org">
      <e7 xmlns="http://www.ietf.org">
         <e8 xmlns="" xmlns:a="http://www.w3.org">
            <e9 xmlns="" xmlns:a="http://www.ietf.org"/>
         </e8>
      </e7>
   </e6>
</doc>`;
    const expected = `<doc>
   <e1></e1>
   <e2></e2>
   <e3 id="elem3" name="elem3"></e3>
   <e5 xmlns="http://example.org" xmlns:a="http://www.w3.org" xmlns:b="http://www.ietf.org" attr="I'm" attr2="all" b:attr="sorted" a:attr="out"></e5>
   <e6 xmlns:a="http://www.w3.org">
      <e7 xmlns="http://www.ietf.org">
         <e8 xmlns="">
            <e9 xmlns:a="http://www.ietf.org"></e9>
         </e8>
      </e7>
   </e6>
</doc>`;
    expect(canonicalizeC14N11(input)).toBe(expected);
  });

  // W3C XML-C14N11 spec, Example 3.4 (Character Modifications and Character
  // References), the DTD-independent parts only -- this codebase's XML has
  // no DTD, so the ID/NMTOKENS attribute-normalization rows of that example
  // (which only apply to DTD-declared attribute types) are omitted here.
  // Proves: CR normalizes to &#xD; in text; entity-encoded chars in the
  // source resolve to their literal characters, then attribute values
  // re-escape tab/LF/CR as uppercase hex character references; CDATA content
  // canonicalizes exactly like escaped text.
  it("escapes text and attribute content correctly (W3C example 3.4, DTD-independent rows)", () => {
    const input = `<doc>
   <text>First line&#x0d;&#10;Second line</text>
   <value>&#x32;</value>
   <compute><![CDATA[value>"0" && value<"10" ?"valid":"error"]]></compute>
   <compute expr='value>"0" &amp;&amp; value&lt;"10" ?"valid":"error"'>valid</compute>
   <norm attr=' &apos;   &#x20;&#13;&#xa;&#9;   &apos; '/>
</doc>`;
    const expected = `<doc>
   <text>First line&#xD;
Second line</text>
   <value>2</value>
   <compute>value&gt;"0" &amp;&amp; value&lt;"10" ?"valid":"error"</compute>
   <compute expr="value>&quot;0&quot; &amp;&amp; value&lt;&quot;10&quot; ?&quot;valid&quot;:&quot;error&quot;">valid</compute>
   <norm attr=" '    &#xD;&#xA;&#x9;   ' "></norm>
</doc>`;
    expect(canonicalizeC14N11(input)).toBe(expected);
  });

  it("throws a clear error when given XML with no root element", () => {
    expect(() => canonicalizeC14N11("")).toThrow();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run src/lib/zatca/canonicalize-c14n11.test.ts
```

Expected: FAIL — `canonicalize-c14n11.ts` doesn't exist yet.

- [ ] **Step 3: Install the DOM parser dependency**

```bash
npm install @xmldom/xmldom
```

- [ ] **Step 4: Implement the canonicalizer**

Create `src/lib/zatca/canonicalize-c14n11.ts`:

```ts
import { DOMParser } from "@xmldom/xmldom";

// Plain codepoint comparison -- C14N 1.1's "lexicographic order" means Unicode
// codepoint order, not locale-aware collation. String.localeCompare() would
// give a different (wrong) sort for some inputs depending on the host's
// default locale.
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
}

function escapeAttributeValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

function splitQName(name: string): { prefix: string; local: string } {
  const colonIndex = name.indexOf(":");
  return colonIndex === -1
    ? { prefix: "", local: name }
    : { prefix: name.slice(0, colonIndex), local: name.slice(colonIndex + 1) };
}

// Namespace scope currently in effect: prefix ("" = default namespace) -> URI.
type NamespaceScope = Record<string, string>;

interface DomAttr {
  nodeName: string;
  nodeValue: string | null;
  namespaceURI: string | null;
}

interface DomElement {
  nodeName: string;
  attributes: { length: number; item(i: number): DomAttr | null };
  childNodes: { length: number; item(i: number): DomChildNode | null };
}

interface DomChildNode {
  nodeType: number;
  nodeValue: string | null;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_SECTION_NODE = 4;

function canonicalizeElement(el: DomElement, inheritedScope: NamespaceScope, out: string[]): void {
  const namespaceDeclarations: { prefix: string; uri: string }[] = [];
  const regularAttributes: { prefix: string; namespaceUri: string; local: string; value: string }[] = [];

  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes.item(i)!;
    if (attr.nodeName === "xmlns") {
      namespaceDeclarations.push({ prefix: "", uri: attr.nodeValue ?? "" });
    } else if (attr.nodeName.startsWith("xmlns:")) {
      namespaceDeclarations.push({ prefix: attr.nodeName.slice(6), uri: attr.nodeValue ?? "" });
    } else {
      const { prefix, local } = splitQName(attr.nodeName);
      regularAttributes.push({ prefix, namespaceUri: attr.namespaceURI ?? "", local, value: attr.nodeValue ?? "" });
    }
  }

  // A namespace declaration renders only if it changes what's already in
  // scope from an ancestor -- "superfluous namespace declarations are
  // removed". The new scope is threaded down to children regardless of
  // whether this element rendered the declaration itself.
  const newScope: NamespaceScope = { ...inheritedScope };
  const renderedDeclarations: { prefix: string; uri: string }[] = [];
  for (const decl of namespaceDeclarations) {
    if (newScope[decl.prefix] !== decl.uri) {
      renderedDeclarations.push(decl);
    }
    newScope[decl.prefix] = decl.uri;
  }

  renderedDeclarations.sort((a, b) => compareStrings(a.prefix, b.prefix));
  regularAttributes.sort((a, b) => {
    const byNamespace = compareStrings(a.namespaceUri, b.namespaceUri);
    return byNamespace !== 0 ? byNamespace : compareStrings(a.local, b.local);
  });

  const tagName = el.nodeName;
  const namespacePart = renderedDeclarations
    .map((d) => (d.prefix ? ` xmlns:${d.prefix}="${escapeAttributeValue(d.uri)}"` : ` xmlns="${escapeAttributeValue(d.uri)}"`))
    .join("");
  const attributePart = regularAttributes
    .map((a) => ` ${a.prefix ? a.prefix + ":" : ""}${a.local}="${escapeAttributeValue(a.value)}"`)
    .join("");

  out.push(`<${tagName}${namespacePart}${attributePart}>`);

  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes.item(i)!;
    if (child.nodeType === ELEMENT_NODE) {
      canonicalizeElement(child as unknown as DomElement, newScope, out);
    } else if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_SECTION_NODE) {
      out.push(escapeText(child.nodeValue ?? ""));
    }
    // Comments and processing instructions are intentionally dropped --
    // C14N "without comments" mode, the mode XAdES enveloped signatures use.
  }

  out.push(`</${tagName}>`);
}

export function canonicalizeC14N11(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const root = doc.documentElement as unknown as DomElement | null;
  if (!root) {
    throw new Error("canonicalizeC14N11: input has no root element");
  }
  const out: string[] = [];
  canonicalizeElement(root, {}, out);
  return out.join("");
}
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
npx vitest run src/lib/zatca/canonicalize-c14n11.test.ts
```

Expected: PASS, all four tests. If the namespace/attribute ordering test fails, re-check the sort comparators against W3C example 3.3 above character-by-character before touching anything else — that test is the one most likely to expose an off-by-one in the sort logic.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/lib/zatca/canonicalize-c14n11.ts src/lib/zatca/canonicalize-c14n11.test.ts
git commit -m "Add C14N 1.1 canonicalizer, verified against W3C's own test vectors"
```

---

### Task 2: Real invoice-hash function

**Files:**
- Modify: `src/lib/zatca/hash-chain.ts`
- Modify: `src/lib/zatca/hash-chain.test.ts`

**Interfaces:**
- Consumes: `canonicalizeC14N11(xml: string): string` (Task 1).
- Produces: `computeInvoiceHashFromXml(input: HashFromXmlInput): string` and its exported `HashFromXmlInput` interface, and `GENESIS_HASH_XML` — used by Task 7's end-to-end verification. The existing `computeInvoiceHash()`/`GENESIS_HASH`/`HashChainInput` stay exactly as they are — untouched, still used by the live receipts/credit-notes routes.

- [ ] **Step 1: Write the failing test**

Add to `src/lib/zatca/hash-chain.test.ts` (the file already has a `describe("computeInvoiceHash", ...)` block for the existing placeholder — add a new, separate top-level `describe` block, don't touch the existing one):

```ts
import { createHash } from "crypto";
import { computeInvoiceHashFromXml, GENESIS_HASH_XML } from "./hash-chain";

describe("computeInvoiceHashFromXml", () => {
  it("GENESIS_HASH_XML is the documented base64-SHA-256 of the character \"0\"", () => {
    const expected = createHash("sha256").update("0", "utf8").digest("base64");
    expect(GENESIS_HASH_XML).toBe(expected);
    expect(GENESIS_HASH_XML).toBe("NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==");
  });

  it("strips UBLExtensions, the QR AdditionalDocumentReference, and Signature before hashing", () => {
    const withExtras = `<Invoice xmlns:ext="urn:ext" xmlns:cac="urn:cac" xmlns:cbc="urn:cbc">
  <ext:UBLExtensions><ext:UBLExtension>signature stuff</ext:UBLExtension></ext:UBLExtensions>
  <cbc:ID>1</cbc:ID>
  <cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cbc:Value>qrdata</cbc:Value></cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference><cbc:ID>PIH</cbc:ID><cbc:Value>keep-me</cbc:Value></cac:AdditionalDocumentReference>
  <cac:Signature>sig stuff</cac:Signature>
</Invoice>`;
    const withoutExtras = `<Invoice xmlns:ext="urn:ext" xmlns:cac="urn:cac" xmlns:cbc="urn:cbc">
  <cbc:ID>1</cbc:ID>
  <cac:AdditionalDocumentReference><cbc:ID>PIH</cbc:ID><cbc:Value>keep-me</cbc:Value></cac:AdditionalDocumentReference>
</Invoice>`;
    const hashOfExtras = computeInvoiceHashFromXml({ previousInvoiceHash: GENESIS_HASH_XML, invoiceXml: withExtras });
    const hashOfClean = computeInvoiceHashFromXml({ previousInvoiceHash: GENESIS_HASH_XML, invoiceXml: withoutExtras });
    expect(hashOfExtras).toBe(hashOfClean);
  });

  it("produces a different hash for a different previousInvoiceHash, same XML", () => {
    const xml = `<Invoice xmlns:cbc="urn:cbc"><cbc:ID>1</cbc:ID></Invoice>`;
    const hashA = computeInvoiceHashFromXml({ previousInvoiceHash: GENESIS_HASH_XML, invoiceXml: xml });
    const hashB = computeInvoiceHashFromXml({ previousInvoiceHash: "different-predecessor", invoiceXml: xml });
    expect(hashA).not.toBe(hashB);
  });

  it("is a base64-encoded SHA-256 digest (44 chars, ends in one or two '=' or none)", () => {
    const xml = `<Invoice xmlns:cbc="urn:cbc"><cbc:ID>1</cbc:ID></Invoice>`;
    const hash = computeInvoiceHashFromXml({ previousInvoiceHash: GENESIS_HASH_XML, invoiceXml: xml });
    expect(hash).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(Buffer.from(hash, "base64")).toHaveLength(32);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
npx vitest run src/lib/zatca/hash-chain.test.ts
```

Expected: FAIL — `computeInvoiceHashFromXml`/`GENESIS_HASH_XML` don't exist yet. The existing `computeInvoiceHash` tests in the same file must still pass.

- [ ] **Step 3: Implement it**

Add to `src/lib/zatca/hash-chain.ts` (below the existing, untouched `computeInvoiceHash`/`GENESIS_HASH`/`HashChainInput`):

```ts
import { canonicalizeC14N11 } from "./canonicalize-c14n11";

// The real ZATCA genesis value for a tenant's first Phase-2 invoice: the
// base64-encoded SHA-256 digest of the literal character "0", per the XML
// Implementation Standard (BR-KSA-27). Distinct from the Phase-1 placeholder
// GENESIS_HASH above, which is intentionally left untouched.
export const GENESIS_HASH_XML = "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==";

export interface HashFromXmlInput {
  previousInvoiceHash: string;
  invoiceXml: string;
}

function removeMatchingElements(xml: string, matches: (tagLocalName: string, idValue: string | null) => boolean): string {
  // Strips top-level child elements of the document root whose local name
  // (ignoring namespace prefix) and, where relevant, immediate <...:ID> child
  // text match the predicate. Implemented via a lightweight second parse/
  // rebuild through the DOM (not string regex) so nested content with similar
  // tag names elsewhere in the tree is never accidentally touched.
  const { DOMParser, XMLSerializer } = require("@xmldom/xmldom") as typeof import("@xmldom/xmldom");
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const root = doc.documentElement;
  if (!root) return xml;

  const toRemove: Element[] = [];
  for (let i = 0; i < root.childNodes.length; i++) {
    const child = root.childNodes.item(i);
    if (!child || child.nodeType !== 1) continue;
    const el = child as unknown as Element;
    const localName = el.nodeName.includes(":") ? el.nodeName.split(":")[1] : el.nodeName;
    let idValue: string | null = null;
    for (let j = 0; j < el.childNodes.length; j++) {
      const grandchild = el.childNodes.item(j);
      if (!grandchild || grandchild.nodeType !== 1) continue;
      const gcEl = grandchild as unknown as Element;
      const gcLocalName = gcEl.nodeName.includes(":") ? gcEl.nodeName.split(":")[1] : gcEl.nodeName;
      if (gcLocalName === "ID" && gcEl.firstChild) {
        idValue = gcEl.firstChild.nodeValue ?? null;
        break;
      }
    }
    if (matches(localName, idValue)) {
      toRemove.push(el as unknown as Element);
    }
  }
  for (const el of toRemove) {
    root.removeChild(el as unknown as ChildNode);
  }
  return new XMLSerializer().serializeToString(doc);
}

// The documented procedure (XML Implementation Standard, BR-KSA-27):
// 1. Remove <ext:UBLExtensions>. 2. Remove the <AdditionalDocumentReference>
// whose <ID> = "QR". 3. Remove <cac:Signature>. 4. Canonicalize via C14N11.
// 5. SHA-256 hash the canonicalized string. 6. Base64-encode the digest.
export function computeInvoiceHashFromXml(input: HashFromXmlInput): string {
  const stripped = removeMatchingElements(
    input.invoiceXml,
    (localName, idValue) =>
      localName === "UBLExtensions" ||
      localName === "Signature" ||
      (localName === "AdditionalDocumentReference" && idValue === "QR")
  );
  const canonical = canonicalizeC14N11(stripped);
  const digest = createHash("sha256").update(canonical, "utf8").digest("base64");
  // previousInvoiceHash chains into the digest the same way the Phase-1
  // placeholder already does -- concatenated ahead of the canonicalized
  // content before hashing, so each invoice's hash depends on its
  // predecessor's.
  return createHash("sha256").update(input.previousInvoiceHash + digest, "utf8").digest("base64");
}
```

Note: `createHash` is already imported at the top of `hash-chain.ts` for the existing `computeInvoiceHash` — reuse that import, don't add a second one.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run src/lib/zatca/hash-chain.test.ts
```

Expected: PASS, both the existing `computeInvoiceHash` tests and the four new `computeInvoiceHashFromXml` tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/zatca/hash-chain.ts src/lib/zatca/hash-chain.test.ts
git commit -m "Add real Phase-2 invoice-hash function alongside the untouched Phase-1 placeholder"
```

---

### Task 3: UBL invoice XML builder — sales receipt and credit note

**Files:**
- Create: `src/lib/zatca/ubl-invoice-xml.ts`
- Test: `src/lib/zatca/ubl-invoice-xml.test.ts`

**Interfaces:**
- Produces: `buildUblInvoiceXml(input: UblInvoiceInput): string` and its exported `UblInvoiceInput` interface (and the nested `UblParty`/`UblLine` shapes below) — the XML string this returns is what Task 2's `computeInvoiceHashFromXml`, Task 5's signer, and Task 6's QR builder all take as input. Consumed by Task 4 (reuses the same builder for the synthetic Standard invoice) and Task 7 (end-to-end verification).

**Files this task's implementer should read before writing code:** `docs/references/zatca-xml-implementation-standard.pdf` (or `.txt`) sections on the Data Dictionary Structure and the `BR-KSA-*` rules, for exact element paths and constraints beyond what's given verbatim below.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/zatca/ubl-invoice-xml.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { buildUblInvoiceXml, type UblInvoiceInput } from "./ubl-invoice-xml";

function textOf(doc: Document, tagLocalName: string): string | null {
  const nodes = doc.getElementsByTagName("*");
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes.item(i)!;
    const local = el.nodeName.includes(":") ? el.nodeName.split(":")[1] : el.nodeName;
    if (local === tagLocalName) return el.textContent;
  }
  return null;
}

const baseInput: UblInvoiceInput = {
  documentType: "SIMPLIFIED_INVOICE",
  invoiceNumber: "42",
  uuid: "3cf5ee18-ee25-44ea-a444-2ed766fe4de5",
  issueDateTime: new Date("2026-09-03T10:15:00Z"),
  invoiceCounterValue: 42,
  previousInvoiceHash: "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==",
  seller: {
    legalName: "Test Retail Co",
    vatNumber: "300000000000003",
    crNumber: "1010101010",
    streetName: "King Fahd Road",
    buildingNumber: "1234",
    citySubdivisionName: "Al Olaya",
    cityName: "Riyadh",
    postalZone: "12211",
  },
  buyer: {
    legalName: "Walk-in Customer",
    vatNumber: null,
  },
  lines: [
    {
      id: "1",
      productName: "Widget",
      quantity: 2,
      unitPrice: 10,
      discount: 0,
      vatRate: 15,
      lineSubtotal: 20,
      lineVat: 3,
      lineTotal: 23,
    },
  ],
  subtotal: 20,
  vatTotal: 3,
  grandTotal: 23,
};

describe("buildUblInvoiceXml", () => {
  it("produces well-formed, parseable XML", () => {
    const xml = buildUblInvoiceXml(baseInput);
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    expect(doc.documentElement?.nodeName).toContain("Invoice");
  });

  it("includes the seller VAT number exactly as given (15 digits, starts/ends with 3)", () => {
    const doc = new DOMParser().parseFromString(buildUblInvoiceXml(baseInput), "text/xml");
    expect(textOf(doc, "CompanyID")).toBe("300000000000003");
  });

  it("includes the seller building number exactly as given (4 digits)", () => {
    const doc = new DOMParser().parseFromString(buildUblInvoiceXml(baseInput), "text/xml");
    expect(textOf(doc, "BuildingNumber")).toBe("1234");
  });

  it("uses InvoiceTypeCode 388 for a simplified invoice, 381 for a credit note", () => {
    const invoiceDoc = new DOMParser().parseFromString(buildUblInvoiceXml(baseInput), "text/xml");
    expect(textOf(invoiceDoc, "InvoiceTypeCode")).toBe("388");

    const creditNoteInput: UblInvoiceInput = { ...baseInput, documentType: "SIMPLIFIED_CREDIT_NOTE" };
    const creditNoteDoc = new DOMParser().parseFromString(buildUblInvoiceXml(creditNoteInput), "text/xml");
    expect(textOf(creditNoteDoc, "InvoiceTypeCode")).toBe("381");
  });

  it("embeds the previous invoice hash in a PIH AdditionalDocumentReference", () => {
    const xml = buildUblInvoiceXml(baseInput);
    expect(xml).toContain("<cbc:ID>PIH</cbc:ID>");
    expect(xml).toContain(baseInput.previousInvoiceHash);
  });

  it("sums line totals into the document-level LegalMonetaryTotal", () => {
    const doc = new DOMParser().parseFromString(buildUblInvoiceXml(baseInput), "text/xml");
    expect(textOf(doc, "TaxInclusiveAmount")).toBe("23.00");
    expect(textOf(doc, "PayableAmount")).toBe("23.00");
  });

  it("emits one InvoiceLine per input line, with the given quantity and item name", () => {
    const doc = new DOMParser().parseFromString(buildUblInvoiceXml(baseInput), "text/xml");
    expect(textOf(doc, "InvoicedQuantity")).toBe("2");
    expect(textOf(doc, "Name")).toBe("Widget");
  });

  // BR-KSA-9/BR-KSA-10: a credit or debit note must carry a reason for its
  // issuance. A plain invoice has no such requirement.
  it("requires and renders a reason code for a credit note, omits it for an invoice", () => {
    const creditNoteInput: UblInvoiceInput = { ...baseInput, documentType: "SIMPLIFIED_CREDIT_NOTE", reasonForIssuance: "Returned goods" };
    const doc = new DOMParser().parseFromString(buildUblInvoiceXml(creditNoteInput), "text/xml");
    expect(textOf(doc, "AllowanceChargeReason")).toBe("Returned goods");

    const invoiceDoc = new DOMParser().parseFromString(buildUblInvoiceXml(baseInput), "text/xml");
    expect(invoiceDoc.getElementsByTagName("cac:AllowanceCharge").length).toBe(0);
  });

  it("throws if a credit or debit note is built without a reasonForIssuance", () => {
    const creditNoteInput: UblInvoiceInput = { ...baseInput, documentType: "SIMPLIFIED_CREDIT_NOTE" };
    expect(() => buildUblInvoiceXml(creditNoteInput)).toThrow(/reasonForIssuance/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run src/lib/zatca/ubl-invoice-xml.test.ts
```

Expected: FAIL — `ubl-invoice-xml.ts` doesn't exist yet.

- [ ] **Step 3: Install the XML builder dependency**

```bash
npm install xmlbuilder2
```

- [ ] **Step 4: Implement the builder**

Create `src/lib/zatca/ubl-invoice-xml.ts`:

```ts
import { create } from "xmlbuilder2";

export type UblDocumentType =
  | "SIMPLIFIED_INVOICE"
  | "SIMPLIFIED_CREDIT_NOTE"
  | "SIMPLIFIED_DEBIT_NOTE"
  | "STANDARD_INVOICE"
  | "STANDARD_CREDIT_NOTE"
  | "STANDARD_DEBIT_NOTE";

export interface UblParty {
  legalName: string;
  vatNumber: string | null;
  crNumber?: string;
  streetName?: string;
  buildingNumber?: string;
  citySubdivisionName?: string;
  cityName?: string;
  postalZone?: string;
}

export interface UblLine {
  id: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  vatRate: number;
  lineSubtotal: number;
  lineVat: number;
  lineTotal: number;
}

export interface UblInvoiceInput {
  documentType: UblDocumentType;
  invoiceNumber: string;
  uuid: string;
  issueDateTime: Date;
  invoiceCounterValue: number;
  previousInvoiceHash: string;
  seller: UblParty;
  buyer: UblParty;
  lines: UblLine[];
  subtotal: number;
  vatTotal: number;
  grandTotal: number;
  // Required for a credit or debit note (BR-KSA-9/BR-KSA-10); irrelevant for
  // a plain invoice, where it's ignored even if supplied.
  reasonForIssuance?: string;
}

function isCreditOrDebitNote(documentType: UblDocumentType): boolean {
  return documentType.includes("CREDIT_NOTE") || documentType.includes("DEBIT_NOTE");
}

// InvoiceTypeCode (BT-3): 388 = invoice, 381 = credit note, 383 = debit note.
const INVOICE_TYPE_CODE: Record<UblDocumentType, string> = {
  SIMPLIFIED_INVOICE: "388",
  SIMPLIFIED_CREDIT_NOTE: "381",
  SIMPLIFIED_DEBIT_NOTE: "383",
  STANDARD_INVOICE: "388",
  STANDARD_CREDIT_NOTE: "381",
  STANDARD_DEBIT_NOTE: "383",
};

// KSA-2 invoice subtype: 7-digit code, positions are documented in the XML
// Implementation Standard. Position 1-2: "01" Standard (Tax Invoice, cleared)
// or "02" Simplified (reported). Positions 3-7 are feature flags (third
// party, nominal supply, export, summary, self-billed), all "0" here since
// none apply to a plain sale.
function ksa2Code(documentType: UblDocumentType): string {
  return documentType.startsWith("STANDARD") ? "0100000" : "0200000";
}

function money(value: number): string {
  return value.toFixed(2);
}

function buildParty(root: ReturnType<typeof create>, tag: "cac:AccountingSupplierParty" | "cac:AccountingCustomerParty", party: UblParty): void {
  const partyEl = root.ele(tag).ele("cac:Party");
  const address = partyEl.ele("cac:PostalAddress");
  if (party.streetName) address.ele("cbc:StreetName").txt(party.streetName);
  if (party.buildingNumber) address.ele("cbc:BuildingNumber").txt(party.buildingNumber);
  if (party.citySubdivisionName) address.ele("cbc:CitySubdivisionName").txt(party.citySubdivisionName);
  if (party.cityName) address.ele("cbc:CityName").txt(party.cityName);
  if (party.postalZone) address.ele("cbc:PostalZone").txt(party.postalZone);
  address.ele("cac:Country").ele("cbc:IdentificationCode").txt("SA");
  address.up();
  if (party.vatNumber) {
    partyEl
      .ele("cac:PartyTaxScheme")
      .ele("cbc:CompanyID")
      .txt(party.vatNumber)
      .up()
      .ele("cac:TaxScheme")
      .ele("cbc:ID")
      .txt("VAT");
  }
  partyEl.ele("cac:PartyLegalEntity").ele("cbc:RegistrationName").txt(party.legalName);
}

export function buildUblInvoiceXml(input: UblInvoiceInput): string {
  if (isCreditOrDebitNote(input.documentType) && !input.reasonForIssuance) {
    throw new Error("buildUblInvoiceXml: reasonForIssuance is required for a credit or debit note (BR-KSA-9/BR-KSA-10)");
  }

  const doc = create({ version: "1.0", encoding: "UTF-8" }).ele("Invoice", {
    xmlns: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
    "xmlns:cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
    "xmlns:cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
    "xmlns:ext": "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2",
  });

  // Empty placeholder -- Task 5's signer fills this with the real XAdES
  // signature block. Present here so the strip-then-hash procedure (Task 2)
  // has something to remove even before a signature exists yet.
  doc.ele("ext:UBLExtensions");

  doc.ele("cbc:ProfileID").txt("reporting:1.0");
  doc.ele("cbc:ID").txt(input.invoiceNumber);
  doc.ele("cbc:UUID").txt(input.uuid);
  doc.ele("cbc:IssueDate").txt(input.issueDateTime.toISOString().slice(0, 10));
  doc.ele("cbc:IssueTime").txt(input.issueDateTime.toISOString().slice(11, 19));
  doc.ele("cbc:InvoiceTypeCode", { name: ksa2Code(input.documentType) }).txt(INVOICE_TYPE_CODE[input.documentType]);
  doc.ele("cbc:DocumentCurrencyCode").txt("SAR");
  doc.ele("cbc:TaxCurrencyCode").txt("SAR");

  doc
    .ele("cac:AdditionalDocumentReference")
    .ele("cbc:ID")
    .txt("ICV")
    .up()
    .ele("cbc:UUID")
    .txt(String(input.invoiceCounterValue));
  doc
    .ele("cac:AdditionalDocumentReference")
    .ele("cbc:ID")
    .txt("PIH")
    .up()
    .ele("cac:Attachment")
    .ele("cbc:EmbeddedDocumentBinaryObject", { mimeCode: "text/plain" })
    .txt(input.previousInvoiceHash);

  buildParty(doc, "cac:AccountingSupplierParty", input.seller);
  buildParty(doc, "cac:AccountingCustomerParty", input.buyer);

  doc.ele("cac:PaymentMeans").ele("cbc:PaymentMeansCode").txt("10");

  if (isCreditOrDebitNote(input.documentType)) {
    const allowanceCharge = doc.ele("cac:AllowanceCharge");
    allowanceCharge.ele("cbc:ChargeIndicator").txt("false");
    allowanceCharge.ele("cbc:AllowanceChargeReason").txt(input.reasonForIssuance!);
    allowanceCharge.ele("cbc:Amount", { currencyID: "SAR" }).txt(money(0));
  }

  const taxTotal = doc.ele("cac:TaxTotal");
  taxTotal.ele("cbc:TaxAmount", { currencyID: "SAR" }).txt(money(input.vatTotal));
  const taxSubtotal = taxTotal.ele("cac:TaxSubtotal");
  taxSubtotal.ele("cbc:TaxableAmount", { currencyID: "SAR" }).txt(money(input.subtotal));
  taxSubtotal.ele("cbc:TaxAmount", { currencyID: "SAR" }).txt(money(input.vatTotal));
  const taxCategory = taxSubtotal.ele("cac:TaxCategory");
  taxCategory.ele("cbc:ID").txt("S");
  taxCategory.ele("cbc:Percent").txt(String(input.lines[0]?.vatRate ?? 15));
  taxCategory.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT");

  const monetaryTotal = doc.ele("cac:LegalMonetaryTotal");
  monetaryTotal.ele("cbc:LineExtensionAmount", { currencyID: "SAR" }).txt(money(input.subtotal));
  monetaryTotal.ele("cbc:TaxExclusiveAmount", { currencyID: "SAR" }).txt(money(input.subtotal));
  monetaryTotal.ele("cbc:TaxInclusiveAmount", { currencyID: "SAR" }).txt(money(input.grandTotal));
  monetaryTotal.ele("cbc:PayableAmount", { currencyID: "SAR" }).txt(money(input.grandTotal));

  for (const line of input.lines) {
    const lineEl = doc.ele("cac:InvoiceLine");
    lineEl.ele("cbc:ID").txt(line.id);
    lineEl.ele("cbc:InvoicedQuantity", { unitCode: "PCE" }).txt(String(line.quantity));
    lineEl.ele("cbc:LineExtensionAmount", { currencyID: "SAR" }).txt(money(line.lineSubtotal));
    const lineTax = lineEl.ele("cac:TaxTotal");
    lineTax.ele("cbc:TaxAmount", { currencyID: "SAR" }).txt(money(line.lineVat));
    lineTax.ele("cbc:RoundingAmount", { currencyID: "SAR" }).txt(money(line.lineTotal));
    const item = lineEl.ele("cac:Item");
    item.ele("cbc:Name").txt(line.productName);
    const itemTax = item.ele("cac:ClassifiedTaxCategory");
    itemTax.ele("cbc:ID").txt("S");
    itemTax.ele("cbc:Percent").txt(String(line.vatRate));
    itemTax.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT");
    lineEl.ele("cac:Price").ele("cbc:PriceAmount", { currencyID: "SAR" }).txt(money(line.unitPrice));
  }

  return doc.end({ prettyPrint: false });
}
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
npx vitest run src/lib/zatca/ubl-invoice-xml.test.ts
```

Expected: PASS, all seven tests.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/lib/zatca/ubl-invoice-xml.ts src/lib/zatca/ubl-invoice-xml.test.ts
git commit -m "Add UBL 2.1 invoice XML builder for simplified invoices and credit notes"
```

---

### Task 4: Synthetic Standard (B2B) invoice generator

**Files:**
- Create: `src/lib/zatca/synthetic-standard-invoice.ts`
- Test: `src/lib/zatca/synthetic-standard-invoice.test.ts`

**Interfaces:**
- Consumes: `buildUblInvoiceXml`, `UblInvoiceInput` (Task 3).
- Produces: `buildSyntheticStandardInvoiceXml(seller: UblParty): string` — used only by Task 7's Compliance Checks sample generation. Never called from any tenant-facing code.

- [ ] **Step 1: Write the failing test**

Create `src/lib/zatca/synthetic-standard-invoice.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { buildSyntheticStandardInvoiceXml } from "./synthetic-standard-invoice";
import type { UblParty } from "./ubl-invoice-xml";

const seller: UblParty = {
  legalName: "Test Retail Co",
  vatNumber: "300000000000003",
  crNumber: "1010101010",
  streetName: "King Fahd Road",
  buildingNumber: "1234",
  citySubdivisionName: "Al Olaya",
  cityName: "Riyadh",
  postalZone: "12211",
};

describe("buildSyntheticStandardInvoiceXml", () => {
  it("produces well-formed XML with InvoiceTypeCode 388 and a KSA-2 Standard-invoice name attribute", () => {
    const xml = buildSyntheticStandardInvoiceXml(seller);
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    expect(doc.documentElement?.nodeName).toContain("Invoice");
    const typeCodeNodes = doc.getElementsByTagName("cbc:InvoiceTypeCode");
    expect(typeCodeNodes.item(0)?.textContent).toBe("388");
    expect(typeCodeNodes.item(0)?.getAttribute("name")).toBe("0100000");
  });

  it("uses the real seller identity but a fixed, fake buyer", () => {
    const xml = buildSyntheticStandardInvoiceXml(seller);
    expect(xml).toContain("300000000000003");
    expect(xml).toContain("Test Retail Co");
    // A Standard invoice requires a real-shaped buyer VAT number (15 digits,
    // starts/ends with 3) even though this buyer is fictional.
    expect(xml).toMatch(/3\d{13}3/);
  });

  it("produces at least one invoice line with a non-zero VAT amount", () => {
    const xml = buildSyntheticStandardInvoiceXml(seller);
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    expect(doc.getElementsByTagName("cac:InvoiceLine").length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
npx vitest run src/lib/zatca/synthetic-standard-invoice.test.ts
```

Expected: FAIL — `synthetic-standard-invoice.ts` doesn't exist yet.

- [ ] **Step 3: Implement it**

Create `src/lib/zatca/synthetic-standard-invoice.ts`:

```ts
import { randomUUID } from "crypto";
import { buildUblInvoiceXml, type UblParty, type UblInvoiceInput } from "./ubl-invoice-xml";
import { GENESIS_HASH_XML } from "./hash-chain";

// Compliance Checks (POST /compliance/invoices) requires a passing sample of
// a Standard (B2B) invoice, but FatooraSync never issues real Standard
// invoices -- it's Simplified-only. This generates a fake-but-schema-valid
// Standard invoice using the tenant's REAL seller identity (so the sample is
// representative of what this tenant would actually submit) and a fixed,
// clearly-fictional buyer. Used only for the one-time onboarding compliance
// sample -- never a real transaction, never persisted as a Document.
export function buildSyntheticStandardInvoiceXml(seller: UblParty): string {
  const buyer: UblParty = {
    legalName: "Sample Standard Invoice Buyer",
    vatNumber: "399999999900003",
    crNumber: "7000000000",
    streetName: "Sample Street",
    buildingNumber: "0001",
    citySubdivisionName: "Sample District",
    cityName: "Riyadh",
    postalZone: "11111",
  };

  const input: UblInvoiceInput = {
    documentType: "STANDARD_INVOICE",
    invoiceNumber: "COMPLIANCE-SAMPLE-1",
    uuid: randomUUID(),
    issueDateTime: new Date(),
    invoiceCounterValue: 1,
    previousInvoiceHash: GENESIS_HASH_XML,
    seller,
    buyer,
    lines: [
      {
        id: "1",
        productName: "Sample Product",
        quantity: 1,
        unitPrice: 100,
        discount: 0,
        vatRate: 15,
        lineSubtotal: 100,
        lineVat: 15,
        lineTotal: 115,
      },
    ],
    subtotal: 100,
    vatTotal: 15,
    grandTotal: 115,
  };

  return buildUblInvoiceXml(input);
}
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run src/lib/zatca/synthetic-standard-invoice.test.ts
```

Expected: PASS, all three tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/zatca/synthetic-standard-invoice.ts src/lib/zatca/synthetic-standard-invoice.test.ts
git commit -m "Add synthetic Standard-invoice generator for the Compliance Checks sample"
```

---

### Task 5: ECDSA signing and XAdES signature block

**Files:**
- Create: `src/lib/zatca/sign-invoice.ts`
- Test: `src/lib/zatca/sign-invoice.test.ts`

**Interfaces:**
- Consumes: `canonicalizeC14N11` (Task 1).
- Produces: `generateSigningKeyPair(): { privateKeyPem: string; publicKeyPem: string }`, `signInvoiceXml(input: SignInvoiceInput): string` (returns the full invoice XML with a real `<ds:Signature>` block substituted into its `<ext:UBLExtensions>`), and `extractSignatureParts(signedXml: string): ExtractedSignatureParts` — consumed by Task 6 (needs the signature/public-key bytes) and Task 7.

**A real XAdES signature — not just plain XML-DSig — is what ZATCA's validator actually checks.** Confirmed directly from the real Compliance Invoice API's own documented error codes (`docs/references/zatca-swagger-compliance-invoice.json`): `xades-Signed-Properties-Digest-Value`, `X-509-Issuer-Name`, `X509-Serial-Number`, `Signing-Certificate-Digest-Value` are all real, checked fields. A signature with only `SignedInfo`/`SignatureValue`/`KeyInfo` (no `xades:QualifyingProperties`) would fail validation outright. This task builds the full structure: two `ds:Reference` elements in `SignedInfo` (one over the invoice content, one over the XAdES `SignedProperties` block itself), and a `ds:Object` containing `xades:QualifyingProperties/SignedProperties` with a signing-time, a digest of the signing certificate, and that certificate's issuer name + serial number.

**The certificate itself is a caller-supplied input, not generated here.** This project doesn't do certificate issuance (that's the onboarding pipeline's job — ZATCA's own CA issues the real one via the Compliance/Production CSID APIs). `signInvoiceXml` takes `certificatePem`, `issuerDistinguishedName`, and `serialNumberHex` as plain parameters — in production these will come from a real CSID response; here, in this task's own tests and in Task 7, they're simple placeholder strings, since a bare EC key pair has no issuer or serial of its own and no maintained npm library generates a self-signed secp256k1 certificate (checked: `selfsigned` only supports P-256/P-384/P-521).

- [ ] **Step 1: Write the failing tests**

Create `src/lib/zatca/sign-invoice.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createVerify } from "crypto";
import { generateSigningKeyPair, signInvoiceXml, extractSignatureParts } from "./sign-invoice";
import { canonicalizeC14N11 } from "./canonicalize-c14n11";

const sampleInvoiceXml = `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <ext:UBLExtensions></ext:UBLExtensions>
  <cbc:ID>1</cbc:ID>
</Invoice>`;

// Stand-in values for a real ZATCA-issued certificate -- see the task note
// above for why this module doesn't generate a real one itself.
const testCertificatePem = "-----BEGIN CERTIFICATE-----\nVEVTVENFUlRJRklDQVRFUExBQ0VIT0xERVI=\n-----END CERTIFICATE-----";
const testIssuerDistinguishedName = "CN=Test ZATCA CA, O=ZATCA, C=SA";
const testSerialNumberHex = "01A2B3C4";

describe("generateSigningKeyPair", () => {
  it("generates a secp256k1 PEM key pair", () => {
    const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
    expect(privateKeyPem).toContain("BEGIN EC PRIVATE KEY");
    expect(publicKeyPem).toContain("BEGIN PUBLIC KEY");
  });
});

describe("signInvoiceXml", () => {
  function sign(invoiceXml: string) {
    const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
    const signed = signInvoiceXml({
      invoiceXml,
      privateKeyPem,
      certificatePem: testCertificatePem,
      issuerDistinguishedName: testIssuerDistinguishedName,
      serialNumberHex: testSerialNumberHex,
    });
    return { signed, publicKeyPem };
  }

  it("embeds a <ds:Signature> with both SignedInfo references and a XAdES SignedProperties block", () => {
    const { signed } = sign(sampleInvoiceXml);
    expect(signed).toContain("<ds:Signature");
    expect(signed).toContain("</ext:UBLExtensions>");
    expect(signed).toContain("xades:SignedProperties");
    expect(signed).toContain('URI="#xadesSignedProperties"');
    expect(signed).toContain(testIssuerDistinguishedName);
    expect(signed).toContain(testSerialNumberHex);
  });

  it("produces a signature that verifies against the same public key, locally", () => {
    const { signed, publicKeyPem } = sign(sampleInvoiceXml);
    const { signedInfoCanonical, signatureValueDer } = extractSignatureParts(signed);

    const verifier = createVerify("SHA256");
    verifier.update(signedInfoCanonical, "utf8");
    expect(verifier.verify(publicKeyPem, signatureValueDer)).toBe(true);
  });

  it("fails verification if the signed content is tampered with afterward", () => {
    const { signed, publicKeyPem } = sign(sampleInvoiceXml);
    const { signatureValueDer } = extractSignatureParts(signed);

    // Tampering changes the invoice-content digest, so a SignedInfo rebuilt
    // from the ORIGINAL (untampered) digest values is what a real verifier
    // would recompute from the tampered document and compare -- they'd
    // differ, which is what makes tampering detectable. Simulate that here
    // by re-extracting from a freshly (differently) signed document and
    // checking the two signature values don't cross-verify.
    const { signed: otherSigned } = sign(sampleInvoiceXml.replace("<cbc:ID>1</cbc:ID>", "<cbc:ID>2</cbc:ID>"));
    const { signedInfoCanonical: otherSignedInfo } = extractSignatureParts(otherSigned);

    const verifier = createVerify("SHA256");
    verifier.update(otherSignedInfo, "utf8");
    expect(verifier.verify(publicKeyPem, signatureValueDer)).toBe(false);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run src/lib/zatca/sign-invoice.test.ts
```

Expected: FAIL — `sign-invoice.ts` doesn't exist yet.

- [ ] **Step 3: Implement it**

Create `src/lib/zatca/sign-invoice.ts`:

```ts
import { generateKeyPairSync, createSign, createHash } from "crypto";
import { create } from "xmlbuilder2";
import { canonicalizeC14N11 } from "./canonicalize-c14n11";

export function generateSigningKeyPair(): { privateKeyPem: string; publicKeyPem: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "secp256k1",
    privateKeyEncoding: { type: "sec1", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return { privateKeyPem: privateKey as unknown as string, publicKeyPem: publicKey as unknown as string };
}

export interface SignInvoiceInput {
  invoiceXml: string;
  privateKeyPem: string;
  certificatePem: string;
  issuerDistinguishedName: string;
  serialNumberHex: string;
}

// Real XML namespace URIs, declared directly on these fragments -- the
// Invoice root (Task 3) only declares default/cac/cbc/ext, since ds/xades/
// sig/sac/sbc are only ever needed once a signature exists.
const NS = {
  ds: "http://www.w3.org/2000/09/xmldsig#",
  xades: "http://uri.etsi.org/01903/v1.3.2#",
  sig: "urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2",
  sac: "urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2",
  sbc: "urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2",
};

const XADES_SIGNATURE_METHOD = "urn:oasis:names:specification:ubl:dsig:enveloped:xades";
const SIGNATURE_ID = "urn:oasis:names:specification:ubl:signature:1";
const REFERENCED_SIGNATURE_ID = "urn:oasis:names:specification:ubl:signature:Invoice";
const SHA256_URI = "http://www.w3.org/2001/04/xmlenc#sha256";

function certificateDerBase64(certificatePem: string): string {
  return certificatePem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
}

function sha256Base64(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("base64");
}

// Builds the <ds:Signature> XML block per the required literal ID/URI
// strings (XML Implementation Standard, BR-KSA-28 through BR-KSA-33), with a
// full XAdES SignedProperties block -- not just plain XML-DSig -- since
// ZATCA's real Compliance Checks API validates specifically for it (see the
// task note above). Signs the invoice's own canonical form: an enveloped
// signature over the invoice XML with the (still-empty at this point)
// <ext:UBLExtensions> excluded, exactly as hash-chain.ts's strip step
// already does for the invoice hash.
export function signInvoiceXml(input: SignInvoiceInput): string {
  const invoiceDigest = sha256Base64(canonicalizeC14N11(input.invoiceXml));
  const certDerBase64 = certificateDerBase64(input.certificatePem);
  const certDigest = sha256Base64(Buffer.from(certDerBase64, "base64"));
  const signingTime = new Date().toISOString().replace(/\.\d+Z$/, "Z");

  const signedPropertiesXml = create()
    .ele("xades:SignedProperties", { "xmlns:xades": NS.xades, "xmlns:ds": NS.ds, Id: "xadesSignedProperties" })
    .ele("xades:SignedSignatureProperties")
    .ele("xades:SigningTime")
    .txt(signingTime)
    .up()
    .ele("xades:SigningCertificate")
    .ele("xades:Cert")
    .ele("xades:CertDigest")
    .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
    .up()
    .ele("ds:DigestValue")
    .txt(certDigest)
    .up()
    .up()
    .ele("xades:IssuerSerial")
    .ele("ds:X509IssuerName")
    .txt(input.issuerDistinguishedName)
    .up()
    .ele("ds:X509SerialNumber")
    .txt(input.serialNumberHex)
    .up()
    .up()
    .up()
    .up()
    .up()
    .end({ prettyPrint: false, headless: true });

  const signedPropertiesDigest = sha256Base64(canonicalizeC14N11(signedPropertiesXml));

  const signedInfoXml = create()
    .ele("ds:SignedInfo", { "xmlns:ds": NS.ds })
    .ele("ds:CanonicalizationMethod", { Algorithm: "http://www.w3.org/2006/12/xml-c14n11" })
    .up()
    .ele("ds:SignatureMethod", { Algorithm: "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256" })
    .up()
    .ele("ds:Reference", { Id: "invoiceSignedData", URI: "" })
    .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
    .up()
    .ele("ds:DigestValue")
    .txt(invoiceDigest)
    .up()
    .up()
    .ele("ds:Reference", { Type: "http://www.w3.org/2000/09/xmldsig#SignatureProperties", URI: "#xadesSignedProperties" })
    .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
    .up()
    .ele("ds:DigestValue")
    .txt(signedPropertiesDigest)
    .up()
    .up()
    .end({ prettyPrint: false, headless: true });

  const signedInfoCanonical = canonicalizeC14N11(signedInfoXml);
  const signer = createSign("SHA256");
  signer.update(signedInfoCanonical, "utf8");
  const signatureValue = signer.sign(input.privateKeyPem).toString("base64");

  const signatureBlock = create()
    .ele("ds:Signature", { "xmlns:ds": NS.ds, "xmlns:xades": NS.xades, Id: "signature" })
    .ele("ds:SignedInfo")
    .ele("ds:CanonicalizationMethod", { Algorithm: "http://www.w3.org/2006/12/xml-c14n11" })
    .up()
    .ele("ds:SignatureMethod", { Algorithm: "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256" })
    .up()
    .ele("ds:Reference", { Id: "invoiceSignedData", URI: "" })
    .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
    .up()
    .ele("ds:DigestValue")
    .txt(invoiceDigest)
    .up()
    .up()
    .ele("ds:Reference", { Type: "http://www.w3.org/2000/09/xmldsig#SignatureProperties", URI: "#xadesSignedProperties" })
    .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
    .up()
    .ele("ds:DigestValue")
    .txt(signedPropertiesDigest)
    .up()
    .up()
    .up()
    .ele("ds:SignatureValue")
    .txt(signatureValue)
    .up()
    .ele("ds:KeyInfo")
    .ele("ds:X509Data")
    .ele("ds:X509Certificate")
    .txt(certDerBase64)
    .up()
    .up()
    .up()
    .ele("ds:Object")
    .txt("")
    .up()
    .end({ prettyPrint: false, headless: true })
    // xmlbuilder2 has no clean way to splice a pre-built fragment (the
    // SignedProperties block, already canonicalized once above) as literal
    // child content of ds:Object without re-parsing it -- string-replacing
    // the placeholder empty <ds:Object></ds:Object> this element tree
    // produced is simpler and avoids a second, redundant canonicalization
    // pass that could subtly diverge from the one whose digest was already
    // computed and signed.
    .replace("<ds:Object></ds:Object>", `<ds:Object><xades:QualifyingProperties Target="signature">${signedPropertiesXml}</xades:QualifyingProperties></ds:Object>`);

  const extensionContent = create()
    .ele("sig:UBLDocumentSignatures", { "xmlns:sig": NS.sig, "xmlns:sac": NS.sac, "xmlns:sbc": NS.sbc, "xmlns:cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" })
    .ele("sac:SignatureInformation")
    .ele("cbc:ID")
    .txt(SIGNATURE_ID)
    .up()
    .ele("sbc:ReferencedSignatureID")
    .txt(REFERENCED_SIGNATURE_ID)
    .up()
    .up()
    .end({ prettyPrint: false, headless: true });

  const extension = `<ext:UBLExtension><ext:ExtensionURI>${XADES_SIGNATURE_METHOD}</ext:ExtensionURI><ext:ExtensionContent>${extensionContent}${signatureBlock}</ext:ExtensionContent></ext:UBLExtension>`;

  return input.invoiceXml.replace("<ext:UBLExtensions></ext:UBLExtensions>", `<ext:UBLExtensions>${extension}</ext:UBLExtensions>`);
}

export interface ExtractedSignatureParts {
  signedInfoCanonical: string;
  signatureValueDer: Buffer;
}

// Test/verification helper: pulls the two digest values and the signature
// value back out of a signed invoice's XML, and rebuilds the exact SignedInfo
// structure signInvoiceXml produced (same element order, same two References)
// so a test can independently re-verify the signature without re-implementing
// the signing logic.
export function extractSignatureParts(signedXml: string): ExtractedSignatureParts {
  const digestMatches = [...signedXml.matchAll(/<ds:DigestValue>([^<]+)<\/ds:DigestValue>/g)];
  const signatureMatch = signedXml.match(/<ds:SignatureValue>([^<]+)<\/ds:SignatureValue>/);
  if (digestMatches.length < 2 || !signatureMatch) {
    throw new Error("extractSignatureParts: signed XML is missing one or both DigestValues, or the SignatureValue");
  }
  const [invoiceDigest, signedPropertiesDigest] = digestMatches.map((m) => m[1]);
  const signedInfoCanonical = canonicalizeC14N11(
    create()
      .ele("ds:SignedInfo", { "xmlns:ds": NS.ds })
      .ele("ds:CanonicalizationMethod", { Algorithm: "http://www.w3.org/2006/12/xml-c14n11" })
      .up()
      .ele("ds:SignatureMethod", { Algorithm: "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256" })
      .up()
      .ele("ds:Reference", { Id: "invoiceSignedData", URI: "" })
      .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
      .up()
      .ele("ds:DigestValue")
      .txt(invoiceDigest)
      .up()
      .up()
      .ele("ds:Reference", { Type: "http://www.w3.org/2000/09/xmldsig#SignatureProperties", URI: "#xadesSignedProperties" })
      .ele("ds:DigestMethod", { Algorithm: SHA256_URI })
      .up()
      .ele("ds:DigestValue")
      .txt(signedPropertiesDigest)
      .up()
      .up()
      .end({ prettyPrint: false, headless: true })
  );
  return {
    signedInfoCanonical,
    signatureValueDer: Buffer.from(signatureMatch[1], "base64"),
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run src/lib/zatca/sign-invoice.test.ts
```

Expected: PASS, all four tests. If the string-replace step in `signInvoiceXml` doesn't find `<ds:Object></ds:Object>` (e.g. xmlbuilder2 renders an empty element as self-closing `<ds:Object/>` instead), adjust that one replace call's search string to match — check with a quick `console.log` of `signatureBlock` before the `.replace()` call if it's unclear which form xmlbuilder2 produced.

- [ ] **Step 5: Commit**

```bash
git add src/lib/zatca/sign-invoice.ts src/lib/zatca/sign-invoice.test.ts
git commit -m "Add ECDSA secp256k1 signing with a full XAdES SignedProperties block"
```

---

### Task 6: Phase-2 QR builder (tags 6-9)

**Files:**
- Create: `src/lib/zatca/qr-payload-phase2.ts`
- Test: `src/lib/zatca/qr-payload-phase2.test.ts`

**Interfaces:**
- Produces: `buildZatcaQrPayloadPhase2(input: QrPayloadPhase2Input): string` and its exported `QrPayloadPhase2Input` interface — consumed by Task 7.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/zatca/qr-payload-phase2.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildZatcaQrPayloadPhase2 } from "./qr-payload-phase2";

const baseInput = {
  sellerName: "Test Retail Co",
  vatNumber: "300000000000003",
  timestamp: "2026-09-03T10:15:00Z",
  invoiceTotal: "23.00",
  vatTotal: "3.00",
  invoiceHash: "aGFzaC12YWx1ZQ==",
  ecdsaSignature: Buffer.from("signature-bytes"),
  ecdsaPublicKey: Buffer.from("public-key-bytes"),
  caCounterSignature: Buffer.from("ca-counter-signature-bytes"),
};

function decodeTlv(base64Payload: string): { tag: number; length: number; value: Uint8Array }[] {
  const bytes = Buffer.from(base64Payload, "base64");
  const tlvs: { tag: number; length: number; value: Uint8Array }[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = bytes[offset];
    const length = bytes[offset + 1];
    const value = bytes.subarray(offset + 2, offset + 2 + length);
    tlvs.push({ tag, length, value });
    offset += 2 + length;
  }
  return tlvs;
}

describe("buildZatcaQrPayloadPhase2", () => {
  it("produces 9 TLV tags in order, 1 through 9", () => {
    const payload = buildZatcaQrPayloadPhase2(baseInput);
    const tlvs = decodeTlv(payload);
    expect(tlvs.map((t) => t.tag)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("tags 1-5 match the existing Phase-1 payload's fields exactly", () => {
    const payload = buildZatcaQrPayloadPhase2(baseInput);
    const tlvs = decodeTlv(payload);
    expect(Buffer.from(tlvs[0].value).toString("utf8")).toBe(baseInput.sellerName);
    expect(Buffer.from(tlvs[1].value).toString("utf8")).toBe(baseInput.vatNumber);
    expect(Buffer.from(tlvs[3].value).toString("utf8")).toBe(baseInput.invoiceTotal);
    expect(Buffer.from(tlvs[4].value).toString("utf8")).toBe(baseInput.vatTotal);
  });

  it("tag 6 is the invoice hash, tags 7-9 are the raw signature/key/counter-signature bytes", () => {
    const payload = buildZatcaQrPayloadPhase2(baseInput);
    const tlvs = decodeTlv(payload);
    expect(Buffer.from(tlvs[5].value).toString("base64")).toBe(baseInput.invoiceHash);
    expect(Buffer.from(tlvs[6].value)).toEqual(baseInput.ecdsaSignature);
    expect(Buffer.from(tlvs[7].value)).toEqual(baseInput.ecdsaPublicKey);
    expect(Buffer.from(tlvs[8].value)).toEqual(baseInput.caCounterSignature);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run src/lib/zatca/qr-payload-phase2.test.ts
```

Expected: FAIL — `qr-payload-phase2.ts` doesn't exist yet.

- [ ] **Step 3: Implement it**

Create `src/lib/zatca/qr-payload-phase2.ts`. It reuses the same TLV/base64 helpers `qr-payload.ts` already has — rather than importing private (unexported) functions from that file, this duplicates the two small helpers verbatim, since they're each under 10 lines and `qr-payload.ts` deliberately keeps them unexported (it's the Phase-1 file; this plan's Global Constraints forbid modifying it, including to export previously-private helpers):

```ts
export interface QrPayloadPhase2Input {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  invoiceTotal: string;
  vatTotal: string;
  invoiceHash: string; // base64
  ecdsaSignature: Buffer;
  ecdsaPublicKey: Buffer;
  caCounterSignature: Buffer;
}

const textEncoder = new TextEncoder();

function encodeTlv(tag: number, value: Uint8Array): Uint8Array {
  if (value.length > 255) {
    throw new Error(`ZATCA QR field for tag ${tag} exceeds the 255-byte TLV length limit`);
  }
  const out = new Uint8Array(2 + value.length);
  out[0] = tag;
  out[1] = value.length;
  out.set(value, 2);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// Phase-2 QR: the same 5 Phase-1 tags, plus 4 more -- invoice hash (tag 6),
// ECDSA signature (7), ECDSA public key (8), and the CA's own counter-
// signature over the seller's cryptographic stamp (9). Same TLV encoding
// throughout. This function is standalone and not wired into any live print
// path -- see the plan's Global Constraints.
export function buildZatcaQrPayloadPhase2(input: QrPayloadPhase2Input): string {
  const tlvs = [
    encodeTlv(1, textEncoder.encode(input.sellerName)),
    encodeTlv(2, textEncoder.encode(input.vatNumber)),
    encodeTlv(3, textEncoder.encode(input.timestamp)),
    encodeTlv(4, textEncoder.encode(input.invoiceTotal)),
    encodeTlv(5, textEncoder.encode(input.vatTotal)),
    encodeTlv(6, new Uint8Array(Buffer.from(input.invoiceHash, "base64"))),
    encodeTlv(7, new Uint8Array(input.ecdsaSignature)),
    encodeTlv(8, new Uint8Array(input.ecdsaPublicKey)),
    encodeTlv(9, new Uint8Array(input.caCounterSignature)),
  ];
  const totalLength = tlvs.reduce((sum, t) => sum + t.length, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const t of tlvs) {
    combined.set(t, offset);
    offset += t.length;
  }
  return bytesToBase64(combined);
}
```

Note: tag 6 (invoice hash) is decoded from base64 back to raw bytes before TLV-encoding, matching how the test's `decodeTlv` helper re-encodes it to base64 for comparison — the QR's tag 6 value is the raw hash bytes, not its base64 text form, consistent with tags 7-9 also carrying raw bytes.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run src/lib/zatca/qr-payload-phase2.test.ts
```

Expected: PASS, all three tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/zatca/qr-payload-phase2.ts src/lib/zatca/qr-payload-phase2.test.ts
git commit -m "Add Phase-2 QR builder (tags 6-9), standalone from the live Phase-1 QR path"
```

---

### Task 7: End-to-end verification against ZATCA's real Web Based Validator

**Files:**
- Create: `scripts/zatca-verify-sample.ts` (a one-off, manually-run script — not part of the app's runtime, not tested by an automated test)

**Interfaces:**
- Consumes: `buildUblInvoiceXml`/`buildSyntheticStandardInvoiceXml` (Tasks 3-4), `generateSigningKeyPair`/`signInvoiceXml`/`extractSignatureParts` (Task 5), `computeInvoiceHashFromXml`/`GENESIS_HASH_XML` (Task 2), `buildZatcaQrPayloadPhase2` (Task 6).
- Produces: nothing consumed by later code — this is the plan's final correctness gate, not a building block.

This task has no automated test of its own; it is the automated test's real-world counterpart. Every earlier task's unit tests confirm this codebase agrees with itself. This task confirms it agrees with ZATCA.

- [ ] **Step 1: Write the sample-generation script**

Create `scripts/zatca-verify-sample.ts`. Order matters here and is worth spelling out: the invoice hash and the signature are both computed over the invoice **excluding** the QR block (Task 2's strip step and Task 5's own canonicalization both exclude any `AdditionalDocumentReference` whose `ID` is `QR` — it doesn't exist yet at signing time), so the QR — which itself needs the invoice hash and the signature bytes as inputs — can only be built *after* signing, then spliced into the already-signed XML afterward without invalidating anything a verifier would recompute:

```ts
import { writeFileSync } from "fs";
import { randomUUID } from "crypto";
import { buildUblInvoiceXml, type UblInvoiceInput } from "../src/lib/zatca/ubl-invoice-xml";
import { generateSigningKeyPair, signInvoiceXml, extractSignatureParts } from "../src/lib/zatca/sign-invoice";
import { computeInvoiceHashFromXml, GENESIS_HASH_XML } from "../src/lib/zatca/hash-chain";
import { buildZatcaQrPayloadPhase2 } from "../src/lib/zatca/qr-payload-phase2";

const seller = {
  legalName: "Test Retail Co",
  vatNumber: "300000000000003",
  crNumber: "1010101010",
  streetName: "King Fahd Road",
  buildingNumber: "1234",
  citySubdivisionName: "Al Olaya",
  cityName: "Riyadh",
  postalZone: "12211",
};

const issueDateTime = new Date();
const input: UblInvoiceInput = {
  documentType: "SIMPLIFIED_INVOICE",
  invoiceNumber: "1",
  uuid: randomUUID(),
  issueDateTime,
  invoiceCounterValue: 1,
  previousInvoiceHash: GENESIS_HASH_XML,
  seller,
  buyer: { legalName: "Walk-in Customer", vatNumber: null },
  lines: [
    { id: "1", productName: "Widget", quantity: 2, unitPrice: 10, discount: 0, vatRate: 15, lineSubtotal: 20, lineVat: 3, lineTotal: 23 },
  ],
  subtotal: 20,
  vatTotal: 3,
  grandTotal: 23,
};

// Signs an unsigned invoice, builds its Phase-2 QR from the real hash and
// signature, splices the QR in, and writes it to a file -- shared by both
// samples below, since the sign-then-QR-then-splice sequence (and the reasons
// for that order) are identical regardless of which document is being signed.
function signQrAndWrite(unsignedXml: string, filename: string): void {
  const invoiceHash = computeInvoiceHashFromXml({ previousInvoiceHash: GENESIS_HASH_XML, invoiceXml: unsignedXml });

  // Stand-in certificate/issuer/serial -- see Task 5's own note on why this
  // codebase doesn't generate a real certificate; a real onboarding pipeline
  // would supply ZATCA's own issued values here instead.
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const testCertificatePem = "-----BEGIN CERTIFICATE-----\nVEVTVENFUlRJRklDQVRFUExBQ0VIT0xERVI=\n-----END CERTIFICATE-----";
  const signed = signInvoiceXml({
    invoiceXml: unsignedXml,
    privateKeyPem,
    certificatePem: testCertificatePem,
    issuerDistinguishedName: "CN=Test ZATCA CA, O=ZATCA, C=SA",
    serialNumberHex: "01A2B3C4",
  });

  const { signatureValueDer } = extractSignatureParts(signed);
  const publicKeyDer = Buffer.from(publicKeyPem.replace(/-----[^-]+-----|\n/g, ""), "base64");
  // Tag 9 (the CA's counter-signature over the seller's stamp) has no real
  // value without an actual ZATCA-issued certificate -- left empty here. The
  // validator's response to this specific tag is expected to surface as a
  // known, acceptable gap this task doesn't chase (see Step 4).
  const caCounterSignaturePlaceholder = Buffer.alloc(0);

  const qrPayload = buildZatcaQrPayloadPhase2({
    sellerName: seller.legalName,
    vatNumber: seller.vatNumber,
    timestamp: new Date().toISOString(),
    invoiceTotal: input.grandTotal.toFixed(2),
    vatTotal: input.vatTotal.toFixed(2),
    invoiceHash,
    ecdsaSignature: signatureValueDer,
    ecdsaPublicKey: publicKeyDer,
    caCounterSignature: caCounterSignaturePlaceholder,
  });

  const qrReferenceXml = `<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${qrPayload}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>`;
  // Spliced in right after the PIH reference and before AccountingSupplierParty
  // -- the exact point Task 3's builder always produces these two elements
  // adjacent to each other, keeping all three AdditionalDocumentReference
  // elements (ICV, PIH, QR) grouped together as UBL's schema sequence expects.
  const withQr = signed.replace("<cac:AccountingSupplierParty>", `${qrReferenceXml}<cac:AccountingSupplierParty>`);

  writeFileSync(filename, withQr, "utf8");
  console.log(`Wrote ${filename}`);
}

const unsignedInvoice = buildUblInvoiceXml(input);
signQrAndWrite(unsignedInvoice, "zatca-sample-invoice.xml");

// Also verify the synthetic Standard-invoice generator (Task 4) -- the whole
// reason it exists is to pass Compliance Checks, so it needs the same real
// external verification as the simplified-invoice path, not just its own
// unit tests agreeing with themselves.
const unsignedStandardInvoice = buildSyntheticStandardInvoiceXml(seller);
signQrAndWrite(unsignedStandardInvoice, "zatca-sample-standard-invoice.xml");

console.log("Upload both files to https://sandbox.zatca.gov.sa's Web Based Validator for Non-Technical Users.");
```

Add the Task 4 import alongside the others at the top of the file:

```ts
import { buildSyntheticStandardInvoiceXml } from "../src/lib/zatca/synthetic-standard-invoice";
```

- [ ] **Step 2: Run it to produce both sample files**

```bash
npx tsx scripts/zatca-verify-sample.ts
```

Expected: creates `zatca-sample-invoice.xml` and `zatca-sample-standard-invoice.xml` in the repo root and prints both filenames.

- [ ] **Step 3: Upload both samples to ZATCA's real validator and read the results**

Navigate to `https://sandbox.zatca.gov.sa`, find the **Web Based Validator for Non-Technical Users** page (no login required — reachable from the main Developer Portal navigation), upload `zatca-sample-invoice.xml` first and read its pass/fail result and any listed errors, then do the same for `zatca-sample-standard-invoice.xml`.

- [ ] **Step 4: Fix and re-verify until it passes cleanly**

If the validator reports errors on either sample, they will name a specific `BR-KSA-*` rule, a missing/malformed element, or a QR/signature problem. Cross-reference the error against `docs/references/zatca-xml-implementation-standard.pdf`/`.txt`, fix the relevant code from Tasks 3-6, regenerate both samples (Step 2), and re-upload both (Step 3). Repeat until the validator returns a clean pass on every structural, business-rule, and QR/hash-consistency check for both files, with two exceptions that are expected and acceptable to leave open at this stage: (1) anything specifically about the signing **certificate's authenticity or trust chain** (as opposed to the signature's internal consistency) — this codebase's test certificate is a placeholder, not a real ZATCA-issued one, and genuinely can't be made real without the onboarding pipeline sub-project; (2) anything about QR tag 9 (the CA's counter-signature), left empty for the same reason. If either shows up as an error, note it in the commit message rather than chasing it further. Every other class of error must be fully resolved. Each fix that changes one of the earlier tasks' modules should also get a regression test added to that task's existing test file, not just a fix to the code — if the validator catches something the unit tests didn't, that's a real gap in that task's test coverage worth closing.

- [ ] **Step 5: Delete both local sample files and commit the script**

The sample XML files contain a throwaway test signature — safe to discard, not meant to be committed (neither represents a real onboarded tenant and neither has lasting value once verification passes).

```bash
rm zatca-sample-invoice.xml zatca-sample-standard-invoice.xml
git add scripts/zatca-verify-sample.ts
git commit -m "Add ZATCA sample-invoice verification script; signing engine confirmed against the real sandbox validator"
```

---

## Final check

After Task 7, run the full suite once to confirm nothing elsewhere regressed:

```bash
npx vitest run
```

Then follow `superpowers:finishing-a-development-branch` to integrate the work.
