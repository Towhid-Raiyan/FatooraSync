const ARABIC_INDIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;
const ARABIC_INDIC_ZERO = 0x0660;

/**
 * Canonical form used for storing and comparing mobile numbers: trims the
 * value, converts Arabic-Indic digits to ASCII, and strips formatting
 * characters (spaces, dashes, dots, parentheses) so "050 123-4567" and
 * "0501234567" are treated as the same mobile number.
 */
export function normalizeMobile(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .trim()
    .replace(ARABIC_INDIC_DIGITS, (digit) => {
      const code = digit.charCodeAt(0);
      const western = code >= 0x06f0 ? code - 0x06f0 : code - ARABIC_INDIC_ZERO;
      return String(western);
    })
    .replace(/[\s\-().]/g, "");
}

export interface CustomerSearchable {
  name: string;
  vatId: string | null;
  phone: string | null;
  isWalkIn: boolean;
  isActive: boolean;
}

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Matches a customer against a search term typed in the name, VAT ID, or
 * mobile field. Searches all three fields at once; mobile matching is
 * formatting-insensitive through normalizeMobile.
 */
export function customerMatchesQuery(
  customer: Pick<CustomerSearchable, "name" | "vatId" | "phone">,
  query: string
): boolean {
  const normalizedQuery = normalizeQuery(query);
  if (!normalizedQuery) return false;
  if (customer.name.toLowerCase().includes(normalizedQuery)) return true;
  if ((customer.vatId ?? "").toLowerCase().includes(normalizedQuery)) return true;
  const mobileQuery = normalizeMobile(normalizedQuery);
  if (!mobileQuery) return false;
  return normalizeMobile(customer.phone).includes(mobileQuery);
}

/**
 * Existing customers that can actually be attached to a saved receipt or
 * quotation. A customer without a mobile number can't satisfy the
 * name + mobile save rule, so surfacing them would silently fall back to the
 * walk-in customer; walk-in/deactivated rows are never offered either.
 */
export function getCustomerSuggestions<T extends CustomerSearchable>(
  customers: T[],
  query: string,
  limit = 8
): T[] {
  if (!query.trim()) return [];
  return customers
    .filter(
      (customer) =>
        !customer.isWalkIn &&
        customer.isActive &&
        normalizeMobile(customer.phone).length > 0 &&
        customerMatchesQuery(customer, query)
    )
    .slice(0, limit);
}

export function findCustomerByMobile<T extends CustomerSearchable>(
  customers: T[],
  mobile: string
): T | undefined {
  const normalized = normalizeMobile(mobile);
  if (!normalized) return undefined;
  return customers.find(
    (customer) =>
      !customer.isWalkIn && customer.isActive && normalizeMobile(customer.phone) === normalized
  );
}
