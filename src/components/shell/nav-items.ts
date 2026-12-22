import type { Dictionary } from "@/lib/i18n/dictionaries/dictionary.types";

export interface NavItem {
  labelKey: keyof Dictionary["nav"];
  href: string | null; // null = visually present but not yet clickable ("coming soon")
  ownerOnly?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { labelKey: "home", href: "/" },
  { labelKey: "newReceipt", href: "/receipts/new" },
  { labelKey: "newQuotation", href: "/quotations/new" },
  { labelKey: "products", href: "/products" },
  { labelKey: "customers", href: "/customers" },
  { labelKey: "suppliers", href: "/suppliers" },
  { labelKey: "supplierReceipts", href: "/suppliers/receipts" },
  { labelKey: "receiptHistory", href: "/receipts" },
  { labelKey: "returns", href: "/returns" },
  { labelKey: "quotationHistory", href: "/quotations" },
  { labelKey: "inventory", href: "/inventory" },
  { labelKey: "statistics", href: "/statistics", ownerOnly: true },
  { labelKey: "settings", href: "/settings", ownerOnly: true },
];

// A nav item is active on its own page and on nested pages that belong to it
// (e.g. a customer/supplier profile page keeps Customers/Suppliers lit). The
// Supplier Receipts section owns everything under /suppliers/receipts, while
// /suppliers/[id] must not light up Supplier Receipts.
export function isNavItemActive(href: string | null, pathname: string): boolean {
  if (href === null) return false;
  if (pathname === href) return true;
  if (href === "/suppliers") {
    return pathname.startsWith("/suppliers/") && !pathname.startsWith("/suppliers/receipts");
  }
  if (href === "/suppliers/receipts") {
    return pathname.startsWith("/suppliers/receipts/");
  }
  if (href === "/customers") {
    return pathname.startsWith("/customers/");
  }
  return false;
}

export function findActiveNavItem(pathname: string): NavItem | undefined {
  return NAV_ITEMS.find((item) => isNavItemActive(item.href, pathname));
}
