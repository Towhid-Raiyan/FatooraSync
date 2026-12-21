import type { CreditPaymentMethodValue } from "./credit-types";

/**
 * Immutable snapshot stored with each generated payment receipt. Everything
 * needed to reprint the receipt later lives here, so later edits to the
 * customer/business or further payments never rewrite an issued receipt.
 */
export interface CreditPaymentReceiptSnapshot {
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
  customer: {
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
    method: CreditPaymentMethodValue;
    note: string | null;
  };
  totals: {
    creditSales: string;
    totalReceived: string;
    remainingAfter: string;
  };
  allocations: {
    documentId: string;
    documentNumber: number;
    amount: string;
  }[];
}

export interface StoredCreditPaymentReceipt {
  id: string;
  paymentId: string;
  number: number;
  receiptNumber: string;
  createdAt: string;
  snapshot: CreditPaymentReceiptSnapshot;
}
