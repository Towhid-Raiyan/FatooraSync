export const RECEIPT_PAYMENT_METHODS = ["CASH", "BANK", "CREDIT"] as const;

export type ReceiptPaymentMethod = (typeof RECEIPT_PAYMENT_METHODS)[number];

export function isReceiptPaymentMethod(value: unknown): value is ReceiptPaymentMethod {
  return (
    typeof value === "string" &&
    (RECEIPT_PAYMENT_METHODS as readonly string[]).includes(value)
  );
}
