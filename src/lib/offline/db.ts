import Dexie, { type Table } from "dexie";
import type { ReceiptPaymentMethod } from "@/lib/receipts/payment-method";

export interface CachedProduct {
  id: string;
  nameEn: string;
  nameAr: string | null;
  sku: string;
  barcode: string | null;
  unitPrice: string;
  vatRate: string | null;
  quantity: string;
  unit: string;
  isActive: boolean;
}

export interface CachedCustomer {
  id: string;
  name: string;
  vatId: string | null;
  crNumber: string | null;
  phone: string | null;
  address: string | null;
  isWalkIn: boolean;
  isActive: boolean;
}

export interface CachedSettings {
  id: "singleton";
  defaultVatRate: string;
  printFormat: "THERMAL" | "A4";
}

export interface CachedTenant {
  // Dexie primary key. Deliberately a fixed literal, not the tenant's real id:
  // this table holds exactly one row -- "whichever tenant's data is currently
  // cached on this device" -- so every caller can just `.get("singleton")`.
  id: "singleton";
  // The tenant's REAL server-side id. Used only to detect that this device has
  // switched to a different tenant's account, so the stale cache can be
  // discarded (see cache-sync.ts) rather than silently mixing two tenants'
  // catalogs and, worse, their number leases.
  tenantId: string;
  tradeNameEn: string;
  tradeNameAr: string | null;
  legalName: string;
  vatNumber: string;
  crNumber: string | null;
  phone: string | null;
  address: string | null;
}

export interface StoredNumberLease {
  id?: number; // Dexie auto-increment primary key
  documentType: "SALES_RECEIPT" | "QUOTATION";
  rangeStart: number;
  rangeEnd: number;
  nextToIssue: number;
}

export interface PendingLine {
  productId: string;
  quantity: number;
  discount: number;
  unitPrice: number;
  // Present only when the cashier typed this line's Total directly rather than
  // its Unit Price -- see calculateLineFromTotal in calculate-totals.ts for why
  // that can't always be losslessly represented as just a different unitPrice.
  lineTotal?: number;
}

export interface PendingDocument {
  uuid: string; // primary key -- also the idempotency key sent to the server
  number: number;
  customer: { name: string; vatId: string; crNumber: string; phone: string; address: string };
  lines: PendingLine[];
  notes: string;
  // Required on newly queued receipts; quotations leave it unset. Optional so
  // receipts queued by an older app build (before Pay by existed) remain
  // readable and can still replay (see outbox.ts).
  paymentMethod?: ReceiptPaymentMethod;
  createdAt: string; // ISO 8601, set at local creation time for offline printing
  status: "pending" | "syncing" | "failed";
}

// A product quick-created while offline, from within New Receipt/New
// Quotation. `id` is a client-generated UUID -- also the idempotency key sent
// to the server (mirrors PendingDocument.uuid) -- and becomes the product's
// REAL, permanent id once synced, so any receipt/quotation line already
// referencing it (via that same id) never needs to be patched up afterward.
// `sku` is deliberately absent: it's always server-generated (see
// src/app/api/products/route.ts), never known until sync.
export interface PendingProduct {
  id: string;
  nameEn: string;
  nameAr: string | null;
  barcode: string | null;
  unit: string;
  unitPrice: string;
  vatRate: string | null;
  quantity: string;
  lowStockThreshold: string | null;
  createdAt: string; // ISO 8601, for replay ordering (products before the sales that reference them)
}

class OfflineDatabase extends Dexie {
  products!: Table<CachedProduct, string>;
  customers!: Table<CachedCustomer, string>;
  settings!: Table<CachedSettings, string>;
  tenant!: Table<CachedTenant, string>;
  numberLeases!: Table<StoredNumberLease, number>;
  pendingReceipts!: Table<PendingDocument, string>;
  pendingQuotations!: Table<PendingDocument, string>;
  pendingProducts!: Table<PendingProduct, string>;

  constructor() {
    super("fatoorasync-offline");
    this.version(1).stores({
      products: "id, sku, barcode",
      customers: "id, vatId",
      settings: "id",
      tenant: "id",
      numberLeases: "++id, documentType",
      pendingReceipts: "uuid, status",
      pendingQuotations: "uuid, status",
    });
    // v2 indexes `createdAt` on the two outbox tables so replay can be ordered
    // by when the sale was actually made (outbox.ts) -- Dexie's `orderBy` only
    // accepts the primary key or a declared index. Tables not named here carry
    // over from v1 unchanged.
    this.version(2).stores({
      pendingReceipts: "uuid, status, createdAt",
      pendingQuotations: "uuid, status, createdAt",
    });
    // v3 adds the offline quick-create-product outbox, indexed by `createdAt`
    // for the same reason as v2: products must replay (and land server-side)
    // before any sale that references them.
    this.version(3).stores({
      pendingProducts: "id, createdAt",
    });
  }
}

export const offlineDb = new OfflineDatabase();
