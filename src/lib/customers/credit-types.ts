import type { ReceiptPaymentMethod } from "@/lib/receipts/payment-method";

export type CreditPaymentMethodValue = "CASH" | "BANK";

export interface CreditProfileCustomer {
  id: string;
  name: string;
  vatId: string | null;
  crNumber: string | null;
  phone: string | null;
  address: string | null;
  isActive: boolean;
  isWalkIn: boolean;
  createdAt: string;
}

export interface CreditProfileSummary {
  purchaseCount: number;
  purchaseTotal: string;
  creditSalesTotal: string;
  creditReceiptCount: number;
  openCreditReceiptCount: number;
  paidTotal: string;
  paymentCount: number;
  outstanding: string;
  lastPurchaseAt: string | null;
  lastPurchaseNumber: number | null;
  status: "none" | "open" | "cleared";
}

export interface CreditPaymentReceiptRef {
  id: string;
  paymentId: string;
  number: number;
  receiptNumber: string;
}

export interface CreditPaymentAllocationRow {
  documentId: string;
  documentNumber: number;
  amount: string;
}

export interface CreditPaymentRow {
  id: string;
  customerId: string;
  amount: string;
  method: CreditPaymentMethodValue;
  note: string | null;
  createdAt: string;
  remainingAfter: string;
  receipt: CreditPaymentReceiptRef | null;
  allocations: CreditPaymentAllocationRow[];
  createdByEmail: string | null;
}

export type CreditActivityEvent =
  | {
      id: string;
      kind: "SALE";
      at: string;
      documentId: string;
      documentNumber: number;
      amount: string;
      runningBalance: string;
    }
  | {
      id: string;
      kind: "PAYMENT";
      at: string;
      paymentId: string;
      amount: string;
      method: CreditPaymentMethodValue;
      note: string | null;
      receipt: CreditPaymentReceiptRef | null;
      allocations: CreditPaymentAllocationRow[];
      runningBalance: string;
    };

export interface CreditProfile {
  customer: CreditProfileCustomer;
  summary: CreditProfileSummary;
  timeline: CreditActivityEvent[];
  timelineTotal: number;
}

export interface CustomerReceiptRow {
  id: string;
  number: number;
  createdAt: string;
  grandTotal: string;
  paymentMethod: ReceiptPaymentMethod | null;
  itemCount: number;
  /** Null for non-credit receipts; 2dp remaining credit for CREDIT receipts. */
  creditRemaining: string | null;
  /** Amount already applied to this credit receipt, 2dp string. */
  creditPaid: string | null;
}

export interface CustomerReceiptsResult {
  receipts: CustomerReceiptRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreditPaymentsResult {
  payments: CreditPaymentRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ReceiptCreditBalanceUpdate {
  documentId: string;
  creditRemaining: string;
  creditPaid: string;
}

export interface RecordCreditPaymentResult {
  payment: CreditPaymentRow;
  profile: CreditProfile;
  updatedReceipts: ReceiptCreditBalanceUpdate[];
  replayed: boolean;
  receiptGenerated: boolean;
}
