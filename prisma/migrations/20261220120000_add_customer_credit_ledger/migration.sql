-- CreateEnum
CREATE TYPE "CreditPaymentMethod" AS ENUM ('CASH', 'BANK');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "nextCreditPaymentNumber" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "CreditPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "CreditPaymentMethod" NOT NULL,
    "note" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditPaymentAllocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "CreditPaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditPaymentReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditPaymentReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CreditPayment_tenantId_customerId_createdAt_idx" ON "CreditPayment"("tenantId", "customerId", "createdAt");

-- CreateIndex
CREATE INDEX "CreditPayment_tenantId_createdAt_idx" ON "CreditPayment"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CreditPayment_tenantId_idempotencyKey_key" ON "CreditPayment"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "CreditPaymentAllocation_tenantId_documentId_idx" ON "CreditPaymentAllocation"("tenantId", "documentId");

-- CreateIndex
CREATE INDEX "CreditPaymentAllocation_tenantId_paymentId_idx" ON "CreditPaymentAllocation"("tenantId", "paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditPaymentAllocation_paymentId_documentId_key" ON "CreditPaymentAllocation"("paymentId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditPaymentReceipt_paymentId_key" ON "CreditPaymentReceipt"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditPaymentReceipt_tenantId_number_key" ON "CreditPaymentReceipt"("tenantId", "number");

-- AddForeignKey
ALTER TABLE "CreditPayment" ADD CONSTRAINT "CreditPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPayment" ADD CONSTRAINT "CreditPayment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPayment" ADD CONSTRAINT "CreditPayment_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPaymentAllocation" ADD CONSTRAINT "CreditPaymentAllocation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPaymentAllocation" ADD CONSTRAINT "CreditPaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "CreditPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPaymentAllocation" ADD CONSTRAINT "CreditPaymentAllocation_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPaymentReceipt" ADD CONSTRAINT "CreditPaymentReceipt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditPaymentReceipt" ADD CONSTRAINT "CreditPaymentReceipt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "CreditPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
