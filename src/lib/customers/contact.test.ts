import { describe, it, expect } from "vitest";
import {
  customerMatchesQuery,
  findCustomerByMobile,
  getCustomerSuggestions,
  normalizeMobile,
  type CustomerSearchable,
} from "./contact";

function customer(overrides: Partial<CustomerSearchable> & { id: string }): CustomerSearchable & { id: string } {
  return {
    name: "Customer",
    vatId: null,
    phone: null,
    isWalkIn: false,
    isActive: true,
    ...overrides,
  };
}

describe("normalizeMobile", () => {
  it("trims and strips spaces, dashes, dots, and parentheses", () => {
    expect(normalizeMobile(" 050 123-4567 ")).toBe("0501234567");
    expect(normalizeMobile("(050) 123.45.67")).toBe("0501234567");
  });

  it("returns an empty string for null, undefined, or blank input", () => {
    expect(normalizeMobile(null)).toBe("");
    expect(normalizeMobile(undefined)).toBe("");
    expect(normalizeMobile("   ")).toBe("");
  });

  it("converts Arabic-Indic digits to ASCII", () => {
    expect(normalizeMobile("٠٥٠١٢٣٤٥٦٧")).toBe("0501234567");
    expect(normalizeMobile("۰۵۰ ۱۲۳ ۴۵۶۷")).toBe("0501234567");
  });
});

describe("customerMatchesQuery", () => {
  const record = customer({
    id: "c1",
    name: "Acme Trading",
    vatId: "300000000000037",
    phone: "0501234567",
  });

  it("matches name case-insensitively", () => {
    expect(customerMatchesQuery(record, "acme")).toBe(true);
    expect(customerMatchesQuery(record, "ACME TRADING")).toBe(true);
  });

  it("matches VAT ID substrings", () => {
    expect(customerMatchesQuery(record, "0000037")).toBe(true);
  });

  it("matches mobile substrings regardless of typing format", () => {
    expect(customerMatchesQuery(record, "050 123")).toBe(true);
    expect(customerMatchesQuery(record, "050-123-4567")).toBe(true);
    expect(customerMatchesQuery(record, "1234567")).toBe(true);
  });

  it("returns false for blank or non-matching queries", () => {
    expect(customerMatchesQuery(record, "   ")).toBe(false);
    expect(customerMatchesQuery(record, "zzz")).toBe(false);
  });
});

describe("getCustomerSuggestions", () => {
  const customers = [
    customer({ id: "name-match", name: "Acme Trading", phone: "0501111111", vatId: "300000000000001" }),
    customer({ id: "vat-match", name: "Beta Co", phone: "0502222222", vatId: "300000000000002" }),
    customer({ id: "phone-match", name: "Gamma Co", phone: "0503333333", vatId: "300000000000003" }),
    customer({ id: "walk-in", name: "Walk-in Customer", phone: "0504444444", isWalkIn: true }),
    customer({ id: "inactive", name: "Dormant Co", phone: "0505555555", isActive: false }),
    customer({ id: "no-phone", name: "No Phone Co", phone: null }),
  ];

  it("searches name, VAT ID, and mobile from one query", () => {
    expect(getCustomerSuggestions(customers, "acme").map((c) => c.id)).toEqual(["name-match"]);
    expect(getCustomerSuggestions(customers, "000000002").map((c) => c.id)).toEqual(["vat-match"]);
    expect(getCustomerSuggestions(customers, "050 333").map((c) => c.id)).toEqual(["phone-match"]);
  });

  it("never suggests the walk-in customer, deactivated customers, or customers without a mobile", () => {
    const allIds = (query: string) => getCustomerSuggestions(customers, query).map((c) => c.id);
    expect(allIds("walk-in")).toEqual([]);
    expect(allIds("dormant")).toEqual([]);
    expect(allIds("no phone")).toEqual([]);
    expect(allIds("0504")).toEqual([]);
    expect(allIds("0505")).toEqual([]);
  });

  it("returns no suggestions for a blank query and caps the list at the limit", () => {
    expect(getCustomerSuggestions(customers, "   ")).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) =>
      customer({ id: `m${i}`, name: `Matching ${i}`, phone: `05000000${String(i).padStart(2, "0")}` })
    );
    expect(getCustomerSuggestions(many, "matching")).toHaveLength(8);
    expect(getCustomerSuggestions(many, "matching", 3)).toHaveLength(3);
  });
});

describe("findCustomerByMobile", () => {
  const customers = [
    customer({ id: "active", name: "Active Co", phone: "0501234567" }),
    customer({ id: "inactive", name: "Inactive Co", phone: "0509999999", isActive: false }),
    customer({ id: "walk-in", name: "Walk-in Customer", phone: "0507777777", isWalkIn: true }),
  ];

  it("finds an active customer by normalized mobile despite formatting differences", () => {
    expect(findCustomerByMobile(customers, "050 123-4567")?.id).toBe("active");
  });

  it("returns undefined for blank, unknown, deactivated, or walk-in mobiles", () => {
    expect(findCustomerByMobile(customers, "")).toBeUndefined();
    expect(findCustomerByMobile(customers, "0500000000")).toBeUndefined();
    expect(findCustomerByMobile(customers, "0509999999")).toBeUndefined();
    expect(findCustomerByMobile(customers, "0507777777")).toBeUndefined();
  });
});
