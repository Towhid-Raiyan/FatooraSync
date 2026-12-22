import { describe, it, expect } from "vitest";
import {
  findSupplierByMobile,
  getSupplierSuggestions,
  normalizeMobile,
  supplierMatchesQuery,
  type SupplierSearchable,
} from "./contact";

function supplier(
  overrides: Partial<SupplierSearchable> & { id: string }
): SupplierSearchable & { id: string } {
  return {
    name: "Supplier",
    vatId: null,
    crNumber: null,
    phone: null,
    isActive: true,
    ...overrides,
  };
}

describe("supplier mobile normalization", () => {
  it("reuses the shared mobile normalizer", () => {
    expect(normalizeMobile(" 050 123-4567 ")).toBe("0501234567");
    expect(normalizeMobile("٠٥٠١٢٣٤٥٦٧")).toBe("0501234567");
    expect(normalizeMobile(null)).toBe("");
  });
});

describe("supplierMatchesQuery", () => {
  const record = supplier({
    id: "s1",
    name: "Jeddah Foods",
    vatId: "300000000000037",
    crNumber: "1010999999",
    phone: "0501234567",
  });

  it("matches name case-insensitively", () => {
    expect(supplierMatchesQuery(record, "jeddah")).toBe(true);
    expect(supplierMatchesQuery(record, "JEDDAH FOODS")).toBe(true);
  });

  it("matches VAT ID and CR number substrings", () => {
    expect(supplierMatchesQuery(record, "0000037")).toBe(true);
    expect(supplierMatchesQuery(record, "1010999")).toBe(true);
  });

  it("matches mobile substrings regardless of typing format", () => {
    expect(supplierMatchesQuery(record, "050 123")).toBe(true);
    expect(supplierMatchesQuery(record, "050-123-4567")).toBe(true);
    expect(supplierMatchesQuery(record, "1234567")).toBe(true);
  });

  it("returns false for blank or non-matching queries", () => {
    expect(supplierMatchesQuery(record, "   ")).toBe(false);
    expect(supplierMatchesQuery(record, "zzz")).toBe(false);
  });
});

describe("getSupplierSuggestions", () => {
  const suppliers = [
    supplier({ id: "name-match", name: "Jeddah Foods", phone: "0501111111", vatId: "300000000000001" }),
    supplier({ id: "vat-match", name: "Beta Trading", phone: "0502222222", vatId: "300000000000002" }),
    supplier({ id: "cr-match", name: "Gamma Est", phone: "0503333333", crNumber: "1010333333" }),
    supplier({ id: "inactive", name: "Dormant Est", phone: "0505555555", isActive: false }),
    supplier({ id: "no-phone", name: "No Mobile Est", phone: null }),
  ];

  it("searches name, VAT ID, CR number, and mobile from one query", () => {
    expect(getSupplierSuggestions(suppliers, "jeddah").map((s) => s.id)).toEqual(["name-match"]);
    expect(getSupplierSuggestions(suppliers, "000000002").map((s) => s.id)).toEqual(["vat-match"]);
    expect(getSupplierSuggestions(suppliers, "101033").map((s) => s.id)).toEqual(["cr-match"]);
    expect(getSupplierSuggestions(suppliers, "050 333").map((s) => s.id)).toEqual(["cr-match"]);
    expect(getSupplierSuggestions(suppliers, "050 222").map((s) => s.id)).toEqual(["vat-match"]);
  });

  it("never suggests deactivated suppliers or suppliers without a mobile", () => {
    expect(getSupplierSuggestions(suppliers, "dormant")).toEqual([]);
    expect(getSupplierSuggestions(suppliers, "no mobile")).toEqual([]);
    expect(getSupplierSuggestions(suppliers, "0505555")).toEqual([]);
  });

  it("returns no suggestions for a blank query and caps the list at the limit", () => {
    expect(getSupplierSuggestions(suppliers, "   ")).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) =>
      supplier({ id: `m${i}`, name: `Matching ${i}`, phone: `050000000${String(i).padStart(2, "0")}` })
    );
    expect(getSupplierSuggestions(many, "matching")).toHaveLength(8);
    expect(getSupplierSuggestions(many, "matching", 3)).toHaveLength(3);
  });
});

describe("findSupplierByMobile", () => {
  const suppliers = [
    supplier({ id: "active", name: "Active Est", phone: "0501234567" }),
    supplier({ id: "inactive", name: "Inactive Est", phone: "0509999999", isActive: false }),
  ];

  it("finds a supplier by normalized mobile despite formatting differences", () => {
    expect(findSupplierByMobile(suppliers, "050 123-4567")?.id).toBe("active");
  });

  it("returns undefined for blank or unknown mobiles", () => {
    expect(findSupplierByMobile(suppliers, "")).toBeUndefined();
    expect(findSupplierByMobile(suppliers, null)).toBeUndefined();
    expect(findSupplierByMobile(suppliers, "0500000000")).toBeUndefined();
  });
});
