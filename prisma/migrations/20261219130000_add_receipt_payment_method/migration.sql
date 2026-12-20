-- CreateEnum
CREATE TYPE "ReceiptPaymentMethod" AS ENUM ('CASH', 'BANK', 'CREDIT');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "paymentMethod" "ReceiptPaymentMethod";
