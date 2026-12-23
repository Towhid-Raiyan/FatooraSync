import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/db/client";
import { POST as createPurchaseReceipt, GET as listPurchaseReceipts } from "./route";
import { GET as getPurchaseReceipt, PATCH as patchPurchaseReceipt } from "./[id]/route";
import { POST as postSupplierPayment } from "@/app/api/suppliers/[id]/credit-payments/route";

let tenantId: string;
let userId: string;
let productAId: string;
let productBId: string;
let mockSession: { user: { tenantId: string; role: string; id: string } } | null = null;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

function postRequest(body: unknown) {
  return createPurchaseReceipt(
    new Request("http://localhost/api/purchase-receipts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

function patchRequest(id: string, body: unknown) {
  return patchPurchaseReceipt(
    new Request(`http://localhost/api/purchase-receipts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

function detailRequest(id: string) {
  return getPurchaseReceipt(new Request(`http://localhost/api/purchase-receipts/${id}`), {
    params: Promise.resolve({ id }),
  });
}

function baseBody(overrides: Record<string, unknown> = {}) {
  return {
    supplierName: "New Vendor Co",
    supplierVatId: "300000000000555",
    supplierCrNumber: "CR-555",
    supplierMobile: "050 555 0001",
    supplierAddress: "Riyadh",
    supplierReceiptNumber: "SUP-1001",
    purchaseDate: "2026-06-01",
    paymentMethod: "BANK",
    notes: "Delivered to the back door",
    lines: [
      { productId: productAId, unit: "PIECE", quantity: 2, unitPrice: 100, vatAmount: 30 },
    ],
    ...overrides,
  };
}

async function stockOf(productId: string) {
  const product = await prisma.product.findUniqueOrThrow({
    where: { id: productId },
    select: { quantity: true },
  });
  return Number(product.quantity);
}

describe("supplier receipt creation and editing flow", () => {
  beforeAll(async () => {
    const uniqueId = Date.now();
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Supplier Receipt Flow Co",
        tradeNameEn: "Supplier Receipt Flow",
        vatNumber: "300000000000551",
      },
    });
    tenantId = tenant.id;
    const user = await prisma.user.create({
      data: {
        tenantId,
        email: `supplier-receipt-flow+${uniqueId}@example.com`,
        passwordHash: "test-hash",
      },
    });
    userId = user.id;
    await prisma.settings.create({ data: { tenantId, defaultVatRate: 15 } });

    const productA = await prisma.product.create({
      data: { tenantId, nameEn: "Flow Widget A", sku: "FWA-1", unitPrice: 100, quantity: 10 },
      select: { id: true },
    });
    productAId = productA.id;
    const productB = await prisma.product.create({
      data: { tenantId, nameEn: "Flow Widget B", sku: "FWB-1", unitPrice: 50, quantity: 10 },
      select: { id: true },
    });
    productBId = productB.id;

    mockSession = { user: { tenantId, role: "OWNER", id: userId } };
  }, 60000);

  afterAll(async () => {
    await prisma.supplierCreditPaymentReceipt.deleteMany({ where: { tenantId } });
    await prisma.supplierCreditPaymentAllocation.deleteMany({ where: { tenantId } });
    await prisma.supplierCreditPayment.deleteMany({ where: { tenantId } });
    await prisma.stockMovement.deleteMany({ where: { tenantId } });
    await prisma.purchaseReceiptLine.deleteMany({ where: { tenantId } });
    await prisma.purchaseReceipt.deleteMany({ where: { tenantId } });
    await prisma.supplier.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.settings.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
  }, 60000);

  let firstReceiptId: string;
  let sharedSupplierId: string;

  it("auto-creates a supplier from flat fields, supports BANK, adds stock, and stores timestamps", { timeout: 60000 }, async () => {
    const res = await postRequest(baseBody());
    expect(res.status).toBe(201);
    const body = await res.json();
    const receipt = body.purchaseReceipt;
    firstReceiptId = receipt.id;
    sharedSupplierId = receipt.supplierId;

    expect(receipt.number).toBe(1);
    expect(receipt.supplierReceiptNumber).toBe("SUP-1001");
    expect(receipt.paymentMethod).toBe("BANK");
    expect(receipt.notes).toBe("Delivered to the back door");
    expect(Number(receipt.subtotal)).toBe(200);
    expect(Number(receipt.vatTotal)).toBe(30);
    expect(Number(receipt.grandTotal)).toBe(230);
    expect(receipt.createdAt).toEqual(expect.any(String));
    expect(receipt.updatedAt).toEqual(expect.any(String));
    expect(receipt.supplier).toMatchObject({
      name: "New Vendor Co",
      vatId: "300000000000555",
      crNumber: "CR-555",
      phone: "0505550001",
      address: "Riyadh",
      isActive: true,
    });
    expect(await stockOf(productAId)).toBe(12);

    const movement = body.movements[0];
    expect(movement).toMatchObject({
      type: "RESTOCK",
      productId: productAId,
      supplierId: sharedSupplierId,
      purchaseReceiptId: firstReceiptId,
    });
    expect(Number(movement.quantityDelta)).toBe(2);
    expect(Number(movement.quantityAfter)).toBe(12);
  });

  it("reuses and refreshes an existing supplier matched by normalized mobile", { timeout: 60000 }, async () => {
    const res = await postRequest(
      baseBody({
        supplierName: "New Vendor Co (Updated)",
        supplierVatId: "300000000000556",
        supplierCrNumber: "CR-556",
        supplierMobile: "050-555-0001",
        supplierAddress: "Jeddah",
        supplierReceiptNumber: "SUP-1002",
        paymentMethod: "CREDIT",
        lines: [
          { productId: productAId, unit: "PIECE", quantity: 1, unitPrice: 100, vatAmount: 15 },
          { productId: productBId, unit: "BOX", quantity: 3, unitPrice: 50, vatAmount: 22.5 },
        ],
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.purchaseReceipt.supplierId).toBe(sharedSupplierId);
    expect(body.purchaseReceipt.supplier).toMatchObject({
      id: sharedSupplierId,
      name: "New Vendor Co (Updated)",
      vatId: "300000000000556",
      crNumber: "CR-556",
      phone: "0505550001",
      address: "Jeddah",
    });
    expect(Number(body.purchaseReceipt.grandTotal)).toBe(287.5);

    const suppliers = await prisma.supplier.findMany({ where: { tenantId } });
    expect(suppliers).toHaveLength(1);
    expect(await stockOf(productAId)).toBe(13);
    expect(await stockOf(productBId)).toBe(13);
  });

  it("requires supplier name and mobile when creating without a supplierId", { timeout: 60000 }, async () => {
    const missingMobile = await postRequest(
      baseBody({
        supplierName: "No Mobile Vendor",
        supplierMobile: "",
        supplierPhone: undefined,
        supplierVatId: null,
        supplierCrNumber: null,
        supplierAddress: null,
      })
    );
    expect(missingMobile.status).toBe(400);
    expect((await missingMobile.json()).error).toBe("Supplier mobile is required");

    const missingName = await postRequest(
      baseBody({ supplierName: "   ", supplierMobile: "0509990001" })
    );
    expect(missingName.status).toBe(400);
    expect((await missingName.json()).error).toBe("Supplier name is required");

    const invalidMethod = await postRequest(baseBody({ paymentMethod: "CHEQUE" }));
    expect(invalidMethod.status).toBe(400);
    expect((await invalidMethod.json()).error).toBe(
      "paymentMethod must be CASH, BANK, or CREDIT"
    );

    const unknownLegacy = await postRequest(
      baseBody({
        supplierId: "00000000-0000-0000-0000-000000000000",
        supplierName: undefined,
        supplierMobile: undefined,
        supplierVatId: undefined,
        supplierCrNumber: undefined,
        supplierAddress: undefined,
      })
    );
    expect(unknownLegacy.status).toBe(404);
  });

  it("lists supplier receipts newest first with supplier VAT ID search", { timeout: 60000 }, async () => {
    const res = await listPurchaseReceipts(
      new Request("http://localhost/api/purchase-receipts?search=000000000556")
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // Both receipts belong to the same supplier, whose VAT ID was refreshed to
    // ...556 when receipt #2 re-submitted the supplier's details.
    expect(body.total).toBe(2);
    expect(body.receipts.map((r: { number: number }) => r.number)).toEqual([2, 1]);
    expect(body.receipts[0]).toMatchObject({
      number: 2,
      supplierId: sharedSupplierId,
      supplierName: "New Vendor Co (Updated)",
      supplierVatId: "300000000000556",
      supplierReceiptNumber: "SUP-1002",
      paymentMethod: "CREDIT",
    });
    expect(Number(body.receipts[0].grandTotal)).toBe(287.5);
    expect(body.receipts[0].createdAt).toEqual(expect.any(String));
    expect(body.receipts[0].updatedAt).toEqual(expect.any(String));

    const all = await listPurchaseReceipts(new Request("http://localhost/api/purchase-receipts"));
    const allBody = await all.json();
    expect(allBody.total).toBe(2);
    expect(allBody.receipts.map((r: { number: number }) => r.number)).toEqual([2, 1]);
  });

  it("edits a supplier receipt, adjusts stock by deltas, and refreshes updatedAt", { timeout: 60000 }, async () => {
    const before = await prisma.purchaseReceipt.findUniqueOrThrow({
      where: { id: firstReceiptId },
      select: { createdAt: true, updatedAt: true },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const res = await patchRequest(firstReceiptId, {
      supplierId: sharedSupplierId,
      supplierName: "Edited Vendor",
      supplierMobile: "0505550001",
      supplierReceiptNumber: "SUP-1001-R2",
      paymentMethod: "CREDIT",
      notes: "Edited note",
      lines: [
        { productId: productAId, unit: "PIECE", quantity: 5, unitPrice: 90, vatAmount: 67.5 },
        { productId: productBId, unit: "BOX", quantity: 1, unitPrice: 40, vatAmount: 6 },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    const updated = body.purchaseReceipt;

    expect(updated).toMatchObject({
      id: firstReceiptId,
      supplierId: sharedSupplierId,
      supplierReceiptNumber: "SUP-1001-R2",
      paymentMethod: "CREDIT",
      notes: "Edited note",
    });
    expect(Number(updated.subtotal)).toBe(490);
    expect(Number(updated.vatTotal)).toBe(73.5);
    expect(Number(updated.grandTotal)).toBe(563.5);
    expect(updated.supplier.name).toBe("Edited Vendor");
    expect(new Date(updated.createdAt).getTime()).toBe(before.createdAt.getTime());
    expect(new Date(updated.updatedAt).getTime()).toBeGreaterThan(before.updatedAt.getTime());

    // A: 2 -> 5 (+3), B: 0 -> 1 (+1)
    expect(await stockOf(productAId)).toBe(16);
    expect(await stockOf(productBId)).toBe(14);
    expect(body.movements).toHaveLength(2);
    expect(
      body.movements.map((m: { type: string; productId: string; quantityDelta: unknown }) => [
        m.type,
        m.productId,
        Number(m.quantityDelta),
      ])
    ).toEqual([
      ["RESTOCK", productAId, 3],
      ["RESTOCK", productBId, 1],
    ]);

    // Remove product B and reduce A by 2 -> append-only ADJUSTMENT for each delta.
    const shrink = await patchRequest(firstReceiptId, {
      supplierId: sharedSupplierId,
      supplierName: "Edited Vendor",
      supplierMobile: "0505550001",
      supplierReceiptNumber: "SUP-1001-R3",
      purchaseDate: "2026-06-02",
      paymentMethod: "BANK",
      lines: [{ productId: productAId, unit: "PIECE", quantity: 3, unitPrice: 90, vatAmount: 40.5 }],
    });
    expect(shrink.status).toBe(200);
    const shrinkBody = await shrink.json();
    expect(Number(shrinkBody.purchaseReceipt.grandTotal)).toBe(310.5);
    expect(await stockOf(productAId)).toBe(14);
    expect(await stockOf(productBId)).toBe(13);
    expect(
      shrinkBody.movements.map((m: { type: string; productId: string; quantityDelta: unknown }) => [
        m.type,
        m.productId,
        Number(m.quantityDelta),
      ])
    ).toEqual([
      ["ADJUSTMENT", productAId, -2],
      ["ADJUSTMENT", productBId, -1],
    ]);
    for (const movement of shrinkBody.movements) {
      expect(movement.reason).toBe("OTHER");
      expect(movement.note).toContain("Purchase receipt #1 edited");
    }

    const detail = await (
      await detailRequest(firstReceiptId)
    ).json();
    expect(detail).toMatchObject({
      id: firstReceiptId,
      supplierId: sharedSupplierId,
      paymentMethod: "BANK",
      notes: "Edited note",
      supplier: {
        id: sharedSupplierId,
        name: "Edited Vendor",
        phone: "0505550001",
      },
      hasCreditPayments: false,
      lines: [{ productId: productAId, quantity: "3", lineVat: "40.5" }],
    });
    expect(detail.createdAt).toEqual(expect.any(String));
    expect(detail.updatedAt).toEqual(expect.any(String));
  });

  it("blocks editing a supplier receipt once a credit payment has been allocated to it", { timeout: 60000 }, async () => {
    // Receipt #2 is a CREDIT receipt for 287.50; pay part of it.
    const payments = await prisma.purchaseReceipt.findFirstOrThrow({
      where: { tenantId, number: 2 },
      select: { id: true },
    });
    const pay = await postSupplierPayment(
      new Request(`http://localhost/api/suppliers/${sharedSupplierId}/credit-payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: "100.00",
          method: "CASH",
          note: null,
          generateReceipt: false,
          idempotencyKey: "flow-lock-1",
        }),
      }),
      { params: Promise.resolve({ id: sharedSupplierId }) }
    );
    expect(pay.status).toBe(201);
    const payBody = await pay.json();
    expect(payBody.payment.allocations[0].purchaseReceiptId).toBe(payments.id);

    const detail = await (await detailRequest(payments.id)).json();
    expect(detail.hasCreditPayments).toBe(true);

    const blocked = await patchRequest(payments.id, {
      supplierId: sharedSupplierId,
      supplierName: "Edited Vendor",
      supplierMobile: "0505550001",
      paymentMethod: "CASH",
      lines: [{ productId: productAId, unit: "PIECE", quantity: 1, unitPrice: 90, vatAmount: 13.5 }],
    });
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error).toBe(
      "This supplier receipt has supplier credit payments recorded and cannot be edited"
    );

    // The untouched edits on receipt #1 still only fail for unknown ids.
    const missing = await patchRequest("00000000-0000-0000-0000-000000000000", {
      supplierReceiptNumber: "NOPE",
    });
    expect(missing.status).toBe(404);
  });
});
