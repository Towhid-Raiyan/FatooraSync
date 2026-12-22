import { normalizeMobile } from "@/lib/customers/contact";

export { normalizeMobile };

export interface SupplierSearchable {
  name: string;
  vatId: string | null;
  crNumber?: string | null;
  phone: string | null;
  isActive: boolean;
}

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Matches a supplier against a search term typed in the supplier name, VAT ID,
 * or mobile field. Mobile matching is formatting-insensitive through
 * normalizeMobile, so "050 123-4567" and "0501234567" match each other.
 */
export function supplierMatchesQuery(
  supplier: Pick<SupplierSearchable, "name" | "vatId" | "phone" | "crNumber">,
  query: string
): boolean {
  const normalizedQuery = normalizeQuery(query);
  if (!normalizedQuery) return false;
  if (supplier.name.toLowerCase().includes(normalizedQuery)) return true;
  if ((supplier.vatId ?? "").toLowerCase().includes(normalizedQuery)) return true;
  if ((supplier.crNumber ?? "").toLowerCase().includes(normalizedQuery)) return true;
  const mobileQuery = normalizeMobile(normalizedQuery);
  if (!mobileQuery) return false;
  return normalizeMobile(supplier.phone).includes(mobileQuery);
}

/**
 * Existing active suppliers that can be attached to a supplier receipt. A
 * supplier without a mobile number can't satisfy the name + mobile save rule,
 * so it isn't offered as an autocomplete suggestion.
 */
export function getSupplierSuggestions<T extends SupplierSearchable>(
  suppliers: T[],
  query: string,
  limit = 8
): T[] {
  if (!query.trim()) return [];
  return suppliers
    .filter(
      (supplier) =>
        supplier.isActive &&
        normalizeMobile(supplier.phone).length > 0 &&
        supplierMatchesQuery(supplier, query)
    )
    .slice(0, limit);
}

export function findSupplierByMobile<T extends SupplierSearchable>(
  suppliers: T[],
  mobile: string | null | undefined
): T | undefined {
  const normalized = normalizeMobile(mobile);
  if (!normalized) return undefined;
  return suppliers.find(
    (supplier) => normalizeMobile(supplier.phone) === normalized
  );
}
