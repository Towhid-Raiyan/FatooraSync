-- Customer uniqueness moves from VAT ID to the mobile number. VAT IDs can
-- repeat (or be absent), while a non-null phone number is unique per tenant.
DROP INDEX "Customer_tenantId_vatId_key";

CREATE UNIQUE INDEX "Customer_tenantId_phone_key" ON "Customer"("tenantId", "phone");
