import type { SupplierCreditPaymentMethodValue } from "./credit-types";

/**
 * Immutable snapshot stored with each generated supplier payment receipt.
 * Everything needed to reprint the receipt later lives here, so later edits to
 * the supplier/business or further payments never rewrite an issued receipt.
 */
export interface SupplierCreditPaymentReceiptSnapshot {
  version: 1;
  serial: number;
  receiptNumber: string;
  issuedAt: string;
  business: {
    legalName: string;
    tradeNameEn: string;
    tradeNameAr: string | null;
    vatNumber: string;
    crNumber: string | null;
    phone: string | null;
    address: string | null;
  };
  supplier: {
    id: string;
    name: string;
    vatId: string | null;
    crNumber: string | null;
    phone: string | null;
    address: string | null;
  };
  payment: {
    id: string;
    amount: string;
    method: SupplierCreditPaymentMethodValue;
    note: string | null;
  };
  totals: {
    creditPurchases: string;
    totalPaid: string;
    remainingAfter: string;
  };
  allocations: {
    purchaseReceiptId: string;
    purchaseReceiptNumber: number;
    amount: string;
  }[];
}

export interface StoredSupplierCreditPaymentReceipt {
  id: string;
  paymentId: string;
  number: number;
  receiptNumber: string;
  createdAt: string;
  snapshot: SupplierCreditPaymentReceiptSnapshot;
}
