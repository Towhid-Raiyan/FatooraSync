-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'BANK';

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "nextSupplierCreditPaymentNumber" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "PurchaseReceipt" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "SupplierCreditPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "CreditPaymentMethod" NOT NULL,
    "note" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierCreditPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierCreditPaymentAllocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "purchaseReceiptId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "SupplierCreditPaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierCreditPaymentReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierCreditPaymentReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierCreditPayment_tenantId_supplierId_createdAt_idx" ON "SupplierCreditPayment"("tenantId", "supplierId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierCreditPayment_tenantId_createdAt_idx" ON "SupplierCreditPayment"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierCreditPayment_tenantId_idempotencyKey_key" ON "SupplierCreditPayment"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "SupplierCreditPaymentAllocation_tenantId_purchaseReceiptId_idx" ON "SupplierCreditPaymentAllocation"("tenantId", "purchaseReceiptId");

-- CreateIndex
CREATE INDEX "SupplierCreditPaymentAllocation_tenantId_paymentId_idx" ON "SupplierCreditPaymentAllocation"("tenantId", "paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierCreditPaymentAllocation_paymentId_purchaseReceiptId_key" ON "SupplierCreditPaymentAllocation"("paymentId", "purchaseReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierCreditPaymentReceipt_paymentId_key" ON "SupplierCreditPaymentReceipt"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierCreditPaymentReceipt_tenantId_number_key" ON "SupplierCreditPaymentReceipt"("tenantId", "number");

-- AddForeignKey
ALTER TABLE "SupplierCreditPayment" ADD CONSTRAINT "SupplierCreditPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPayment" ADD CONSTRAINT "SupplierCreditPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPayment" ADD CONSTRAINT "SupplierCreditPayment_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPaymentAllocation" ADD CONSTRAINT "SupplierCreditPaymentAllocation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPaymentAllocation" ADD CONSTRAINT "SupplierCreditPaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "SupplierCreditPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPaymentAllocation" ADD CONSTRAINT "SupplierCreditPaymentAllocation_purchaseReceiptId_fkey" FOREIGN KEY ("purchaseReceiptId") REFERENCES "PurchaseReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPaymentReceipt" ADD CONSTRAINT "SupplierCreditPaymentReceipt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierCreditPaymentReceipt" ADD CONSTRAINT "SupplierCreditPaymentReceipt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "SupplierCreditPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
