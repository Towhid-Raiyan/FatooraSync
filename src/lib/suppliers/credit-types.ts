export type SupplierCreditPaymentMethodValue = "CASH" | "BANK";

export type PurchasePaymentMethodValue = "CASH" | "BANK" | "CREDIT";

export interface SupplierCreditProfileSupplier {
  id: string;
  name: string;
  vatId: string | null;
  crNumber: string | null;
  phone: string | null;
  address: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierCreditProfileSummary {
  purchaseCount: number;
  purchaseTotal: string;
  creditPurchasesTotal: string;
  creditReceiptCount: number;
  openCreditReceiptCount: number;
  paidTotal: string;
  paymentCount: number;
  outstanding: string;
  lastPurchaseAt: string | null;
  lastPurchaseNumber: number | null;
  status: "none" | "open" | "cleared";
}

export interface SupplierCreditPaymentReceiptRef {
  id: string;
  paymentId: string;
  number: number;
  receiptNumber: string;
}

export interface SupplierCreditPaymentAllocationRow {
  purchaseReceiptId: string;
  purchaseReceiptNumber: number;
  amount: string;
}

export interface SupplierCreditPaymentRow {
  id: string;
  supplierId: string;
  amount: string;
  method: SupplierCreditPaymentMethodValue;
  note: string | null;
  createdAt: string;
  remainingAfter: string;
  receipt: SupplierCreditPaymentReceiptRef | null;
  allocations: SupplierCreditPaymentAllocationRow[];
  createdByEmail: string | null;
}

export type SupplierCreditActivityEvent =
  | {
      id: string;
      kind: "PURCHASE";
      at: string;
      purchaseReceiptId: string;
      purchaseReceiptNumber: number;
      amount: string;
      runningBalance: string;
    }
  | {
      id: string;
      kind: "PAYMENT";
      at: string;
      paymentId: string;
      amount: string;
      method: SupplierCreditPaymentMethodValue;
      note: string | null;
      receipt: SupplierCreditPaymentReceiptRef | null;
      allocations: SupplierCreditPaymentAllocationRow[];
      runningBalance: string;
    };

export interface SupplierCreditProfile {
  supplier: SupplierCreditProfileSupplier;
  summary: SupplierCreditProfileSummary;
  timeline: SupplierCreditActivityEvent[];
  timelineTotal: number;
}

export interface SupplierReceiptRow {
  id: string;
  number: number;
  supplierReceiptNumber: string | null;
  createdAt: string;
  updatedAt: string;
  purchaseDate: string;
  grandTotal: string;
  paymentMethod: PurchasePaymentMethodValue;
  itemCount: number;
  /** Null for non-credit receipts; 2dp remaining credit for CREDIT receipts. */
  creditRemaining: string | null;
  /** Amount already paid to the supplier for this credit receipt, 2dp string. */
  creditPaid: string | null;
}

export interface SupplierReceiptsResult {
  receipts: SupplierReceiptRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SupplierCreditPaymentsResult {
  payments: SupplierCreditPaymentRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SupplierReceiptCreditBalanceUpdate {
  purchaseReceiptId: string;
  creditRemaining: string;
  creditPaid: string;
}

export interface RecordSupplierCreditPaymentResult {
  payment: SupplierCreditPaymentRow;
  profile: SupplierCreditProfile;
  updatedReceipts: SupplierReceiptCreditBalanceUpdate[];
  replayed: boolean;
  receiptGenerated: boolean;
}
