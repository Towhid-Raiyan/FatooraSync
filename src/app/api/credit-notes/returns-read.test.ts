import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { withTenant } from "@/lib/db/tenant-context";
import { getCreditableLines } from "@/lib/receipts/creditable-lines";
import { POST as createReceipt, GET as listReceipts } from "@/app/api/receipts/route";
import { GET as receiptPrintData } from "@/app/api/receipts/[id]/print-data/route";
import { POST as createCreditNote } from "@/app/api/credit-notes/route";

let tenantId: string;
let userId: string;
let productId: string;
let mockSession: { user: { tenantId: string; id: string } } | null = null;
let keySeq = 0;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

async function seedReceipt(quantities: number[]) {
  const response = await createReceipt(
    new Request("http://localhost/api/receipts", {
      method: "POST",
      body: JSON.stringify({
        customer: { name: "", vatId: "" },
        lines: quantities.map((quantity) => ({ productId, quantity: String(quantity) })),
        paymentMethod: "CASH",
      }),
    })
  );
  return response.json();
}

function returnRequest(originalDocumentId: string, originalLineId: string, quantity: number) {
  return new Request("http://localhost/api/credit-notes", {
    method: "POST",
    body: JSON.stringify({
      originalDocumentId,
      idempotencyKey: `returns-read-test-${++keySeq}`,
      lines: [{ originalLineId, quantity }],
      reason: "Damaged item",
      refund: { method: "BANK_TRANSFER", reference: "TRX-READ-1" },
    }),
  });
}

describe("returns read models", () => {
  beforeAll(async () => {
    const uniqueId = Date.now();
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Returns Read Co",
        tradeNameEn: "Returns Read Shop",
        vatNumber: `30000000009${uniqueId.toString().slice(-4)}`,
      },
    });
    tenantId = tenant.id;
    const user = await prisma.user.create({
      data: { tenantId, email: `returns-read-test+${uniqueId}@example.com`, passwordHash: "test-hash" },
    });
    userId = user.id;
    mockSession = { user: { tenantId, id: userId } };
    await prisma.settings.create({ data: { tenantId, defaultVatRate: 15 } });
    await withTenant(tenantId, (tx) =>
      tx.customer.create({
        data: { name: "Walk-in Customer", isWalkIn: true } as Prisma.CustomerUncheckedCreateInput,
      })
    );
    const product = await withTenant(tenantId, (tx) =>
      tx.product.create({
        data: { nameEn: "Returns Read Product", unitPrice: 10, quantity: 1000 } as Prisma.ProductUncheckedCreateInput,
      })
    );
    productId = product.id;
  }, 30000);

  afterAll(async () => {
    await prisma.stockMovement.deleteMany({ where: { tenantId } });
    await prisma.refund.deleteMany({ where: { tenantId } });
    await prisma.documentLine.deleteMany({ where: { tenantId } });
    await prisma.document.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.settings.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  }, 30000);

  it("reports remaining lines, prior returns and refund totals, and toggles returnable flags", { timeout: 30000 }, async () => {
    const receipt = await seedReceipt([3]);
    const lineId = receipt.lines[0].id;

    const firstRes = await createCreditNote(
      returnRequest(receipt.id, lineId, 2)
    );
    expect(firstRes.status).toBe(201);
    const first = await firstRes.json();

    const partial = await getCreditableLines(tenantId, receipt.id);
    expect(partial).not.toBeNull();
    expect(partial?.hasRemainingCreditableLines).toBe(true);
    expect(partial?.alreadyCreditedTotal).toBe(Number(first.grandTotal));
    expect(partial?.remainingRefundable).toBe(
      Math.round((Number(receipt.grandTotal) - Number(first.grandTotal)) * 100) / 100
    );
    expect(partial?.priorReturns).toHaveLength(1);
    expect(partial?.priorReturns[0].refund).toEqual({
      method: "BANK_TRANSFER",
      reference: "TRX-READ-1",
    });
    expect(partial?.priorReturns[0].lines[0].quantity).toBe(2);
    const partialLine = partial!.lines[0];
    expect(partialLine.unit).toBe("PIECE");
    expect(partialLine.remainingQuantity).toBe(1);
    expect(partialLine.creditedQuantity).toBe(2);
    expect(partialLine.creditedLineTotal).toBe(Number(first.lines[0].lineTotal));
    expect(partialLine.originalLineTotal).toBe(Number(receipt.lines[0].lineTotal));

    const historyPartial = await listReceipts(
      new Request(`http://localhost/api/receipts?page=1&search=${receipt.number}`)
    );
    const historyPartialBody = await historyPartial.json();
    const rowPartial = historyPartialBody.receipts.find((row: { id: string }) => row.id === receipt.id);
    expect(rowPartial.hasRemainingReturnable).toBe(true);

    const printPartialRes = await receiptPrintData(
      new Request(`http://localhost/api/receipts/${receipt.id}/print-data`),
      { params: Promise.resolve({ id: receipt.id }) }
    );
    expect((await printPartialRes.json()).hasRemainingCreditableLines).toBe(true);

    const finalRes = await createCreditNote(returnRequest(receipt.id, lineId, 1));
    expect(finalRes.status).toBe(201);

    const complete = await getCreditableLines(tenantId, receipt.id);
    expect(complete?.hasRemainingCreditableLines).toBe(false);
    expect(complete?.remainingRefundable).toBe(0);
    expect(complete?.lines[0].remainingQuantity).toBe(0);
    expect(complete?.priorReturns).toHaveLength(2);

    const historyComplete = await listReceipts(
      new Request(`http://localhost/api/receipts?page=1&search=${receipt.number}`)
    );
    const historyCompleteBody = await historyComplete.json();
    const rowComplete = historyCompleteBody.receipts.find((row: { id: string }) => row.id === receipt.id);
    expect(rowComplete.hasRemainingReturnable).toBe(false);

    const printCompleteRes = await receiptPrintData(
      new Request(`http://localhost/api/receipts/${receipt.id}/print-data`),
      { params: Promise.resolve({ id: receipt.id }) }
    );
    expect((await printCompleteRes.json()).hasRemainingCreditableLines).toBe(false);
  });
});
