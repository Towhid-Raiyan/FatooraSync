import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { withTenant } from "@/lib/db/tenant-context";
import { POST as createReceipt } from "@/app/api/receipts/route";
import { POST, GET } from "./route";

let tenantId: string;
let userId: string;
let productId: string;
let keySeq = 0;
let mockSession: { user: { tenantId: string; id: string } } | null = null;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

function postRequest(body: Record<string, unknown>) {
  const payload = {
    idempotencyKey: `test-idem-${++keySeq}`,
    reason: "Damaged item",
    refund: { method: "CASH" },
    ...body,
  };
  return new Request("http://localhost/api/credit-notes", { method: "POST", body: JSON.stringify(payload) });
}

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

describe("POST /api/credit-notes", () => {
  beforeAll(async () => {
    const uniqueId = Date.now();
    const tenant = await prisma.tenant.create({
      data: { legalName: "Credit Note Route Co", tradeNameEn: "Credit Note Route Shop", vatNumber: `30000000002${uniqueId.toString().slice(-4)}` },
    });
    tenantId = tenant.id;
    const user = await prisma.user.create({
      data: { tenantId, email: `credit-note-route-test+${uniqueId}@example.com`, passwordHash: "test-hash" },
    });
    userId = user.id;
    mockSession = { user: { tenantId, id: userId } };
    await prisma.settings.create({ data: { tenantId, defaultVatRate: 15 } });
    await withTenant(tenantId, (tx) =>
      tx.customer.create({ data: { name: "Walk-in Customer", isWalkIn: true } as Prisma.CustomerUncheckedCreateInput })
    );
    const product = await withTenant(tenantId, (tx) =>
      tx.product.create({ data: { nameEn: "Credit Note Product", unitPrice: 10, quantity: 1000 } as Prisma.ProductUncheckedCreateInput })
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

  it(
    "fully credits a single-line receipt, restores stock, and chains the invoice hash",
    { timeout: 20000 },
    async () => {
      const receipt = await seedReceipt([2]);
      const productBefore = await withTenant(tenantId, (tx) => tx.product.findUniqueOrThrow({ where: { id: productId } }));

      const response = await POST(
        postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 2 }] })
      );
      expect(response.status).toBe(201);
      const body = await response.json();
      expect(body.type).toBe("CREDIT_NOTE");
      expect(body.creditNoteOfDocumentId).toBe(receipt.id);
      expect(body.previousInvoiceHash).toBe(receipt.invoiceHash);
      expect(Number(body.grandTotal)).toBe(Number(receipt.grandTotal));

      const productAfter = await withTenant(tenantId, (tx) => tx.product.findUniqueOrThrow({ where: { id: productId } }));
      expect(Number(productAfter.quantity)).toBe(Number(productBefore.quantity) + 2);

      const movement = await withTenant(tenantId, (tx) =>
        tx.stockMovement.findFirst({ where: { documentId: body.id, type: "RETURN" } })
      );
      expect(movement).toBeTruthy();
      expect(Number(movement!.quantityDelta)).toBe(2);

      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      expect(tenant.lastInvoiceHash).toBe(body.invoiceHash);
    }
  );

  it(
    "fully credits a line where the cashier typed a Total, reconciling exactly to the original (no off-by-a-cent)",
    { timeout: 20000 },
    async () => {
      // 3 units, a typed lineTotal of 12.00, default 15% VAT: this is the exact
      // combination calculateLineFromTotal's own comment cites as one where the
      // subtotal-first math (calculateLine, working forward from the back-solved
      // unitPrice) can't land on 12.00 -- it lands on 11.99 instead. A full credit
      // that recomputes forward from the stored unitPrice would therefore produce
      // a credit note that's 1 cent short of the receipt it's crediting.
      const response = await createReceipt(
        new Request("http://localhost/api/receipts", {
          method: "POST",
          body: JSON.stringify({
            customer: { name: "", vatId: "" },
            lines: [{ productId, quantity: "3", lineTotal: "12.00" }],
            paymentMethod: "CASH",
          }),
        })
      );
      const receipt = await response.json();
      expect(Number(receipt.lines[0].lineTotal)).toBe(12);

      const creditResponse = await POST(
        postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 3 }] })
      );
      expect(creditResponse.status).toBe(201);
      const creditNote = await creditResponse.json();

      expect(Number(creditNote.lines[0].lineTotal)).toBe(Number(receipt.lines[0].lineTotal));
      expect(Number(creditNote.grandTotal)).toBe(Number(receipt.grandTotal));
    }
  );

  it("partially credits one line of a multi-line receipt", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([3, 5]);
    const response = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }] })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.lines).toHaveLength(1);
    expect(Number(body.lines[0].quantity)).toBe(1);
    expect(body.lines[0].creditedForLineId).toBe(receipt.lines[0].id);
  });

  it("rejects crediting more than what remains on a line", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2]);
    const response = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 3 }] })
    );
    expect(response.status).toBe(400);
  });

  it(
    "under two truly concurrent requests crediting the same line's last unit, exactly one succeeds",
    { timeout: 20000 },
    async () => {
      const receipt = await seedReceipt([1]);
      const [first, second] = await Promise.all([
        POST(postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }] })),
        POST(postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }] })),
      ]);
      const statuses = [first.status, second.status].sort();
      // The tenant-row lock (taken via the nextCreditNoteNumber increment, before
      // either transaction re-reads how much of the line is already credited)
      // serializes these two transactions -- whichever commits first sees the
      // line as untouched and succeeds; the other re-reads after that commit,
      // sees the line fully credited, and is rejected. Both succeeding would
      // mean the line was credited twice for a receipt that only had 1 unit.
      expect(statuses).toEqual([201, 400]);
    }
  );

  it("rejects a second credit note that would exceed what's left after a prior one", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2]);
    const first = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }] })
    );
    expect(first.status).toBe(201);
    const second = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 2 }] })
    );
    expect(second.status).toBe(400);
  });

  it("rejects a single request that repeats the same line and together over-credits it", { timeout: 20000 }, async () => {
    // A receipt with only 1 unit remaining on the line: two entries in the same
    // request each individually ask for 1 (each passing a naive "1 > 1 is
    // false" check on its own), but together they ask for 2 -- more than the
    // line has. This must be rejected as a whole, not split into one accepted
    // and one rejected line within a single credit note.
    const receipt = await seedReceipt([1]);
    const response = await POST(
      postRequest({
        originalDocumentId: receipt.id,
        lines: [
          { originalLineId: receipt.lines[0].id, quantity: 1 },
          { originalLineId: receipt.lines[0].id, quantity: 1 },
        ],
      })
    );
    expect(response.status).toBe(400);
  });

  it("rejects an originalLineId that belongs to a different receipt", { timeout: 20000 }, async () => {
    const receiptA = await seedReceipt([2]);
    const receiptB = await seedReceipt([2]);
    const response = await POST(
      postRequest({ originalDocumentId: receiptA.id, lines: [{ originalLineId: receiptB.lines[0].id, quantity: 1 }] })
    );
    expect(response.status).toBe(400);
  });

  it("rejects crediting a credit note (not a sales receipt)", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2]);
    const creditNoteResponse = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }] })
    );
    const creditNote = await creditNoteResponse.json();
    const secondCreditNote = await withTenant(tenantId, (tx) =>
      tx.document.findFirstOrThrow({ where: { id: creditNote.id }, include: { lines: true } })
    );
    const response = await POST(
      postRequest({
        originalDocumentId: secondCreditNote.id,
        lines: [{ originalLineId: secondCreditNote.lines[0].id, quantity: 1 }],
      })
    );
    expect(response.status).toBe(404);
  });

  it("rejects crediting a quotation", { timeout: 20000 }, async () => {
    const customer = await withTenant(tenantId, (tx) => tx.customer.findFirstOrThrow({ where: { isWalkIn: true } }));
    const quotation = await withTenant(tenantId, (tx) =>
      tx.document.create({
        data: {
          tenantId,
          type: "QUOTATION",
          number: 999,
          customerId: customer.id,
          subtotal: 10,
          vatTotal: 1.5,
          grandTotal: 11.5,
          lines: {
            create: [
              {
                tenantId,
                productId,
                productName: "Credit Note Product",
                quantity: 1,
                unitPrice: 10,
                discount: 0,
                vatRate: 15,
                lineSubtotal: 10,
                lineVat: 1.5,
                lineTotal: 11.5,
              },
            ],
          },
        } as unknown as Prisma.DocumentUncheckedCreateInput,
        include: { lines: true },
      })
    );
    const response = await POST(
      postRequest({ originalDocumentId: quotation.id, lines: [{ originalLineId: quotation.lines[0].id, quantity: 1 }] })
    );
    expect(response.status).toBe(404);
  });

  it("rejects an empty lines array", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2]);
    const response = await POST(postRequest({ originalDocumentId: receipt.id, lines: [] }));
    expect(response.status).toBe(400);
  });

  it("validates reason, refund method and idempotencyKey", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2]);
    const line = { originalLineId: receipt.lines[0].id, quantity: 1 };

    const noReason = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [line], reason: "   " })
    );
    expect(noReason.status).toBe(400);

    const badMethod = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [line], refund: { method: "CARD" } })
    );
    expect(badMethod.status).toBe(400);

    const noRefund = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [line], refund: undefined })
    );
    expect(noRefund.status).toBe(400);

    const noKey = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [line], idempotencyKey: "   " })
    );
    expect(noKey.status).toBe(400);

    const duplicateLine = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [line, line] })
    );
    expect(duplicateLine.status).toBe(400);
  });

  it("records the refund, reason, audit user and per-line restock choice", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2, 1]);
    const productBefore = await withTenant(tenantId, (tx) =>
      tx.product.findUniqueOrThrow({ where: { id: productId } })
    );

    const response = await POST(
      postRequest({
        originalDocumentId: receipt.id,
        lines: [
          { originalLineId: receipt.lines[0].id, quantity: 1, restock: false },
          { originalLineId: receipt.lines[1].id, quantity: 1, restock: true },
        ],
        reason: "  Damaged item  ",
        notes: "  Box was crushed  ",
        refund: { method: "BANK_TRANSFER", reference: "  TRX-88213  " },
      })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.reason).toBe("Damaged item");
    expect(body.notes).toBe("Box was crushed");
    expect(body.createdByUserId).toBe(userId);
    expect(body.idempotencyKey).toBeTruthy();
    expect(body.refund.method).toBe("BANK_TRANSFER");
    expect(body.refund.reference).toBe("TRX-88213");
    expect(Number(body.refund.amount)).toBe(Number(body.grandTotal));

    const stored = await withTenant(tenantId, (tx) =>
      tx.document.findUniqueOrThrow({ where: { id: body.id }, include: { lines: true, refund: true } })
    );
    const restockedLine = stored.lines.find((line) => line.creditedForLineId === receipt.lines[0].id);
    const keptLine = stored.lines.find((line) => line.creditedForLineId === receipt.lines[1].id);
    expect(restockedLine?.restock).toBe(false);
    expect(keptLine?.restock).toBe(true);
    expect(stored.refund?.createdByUserId).toBe(userId);

    // Only the line with restock=true returns stock; the damaged line is still
    // refunded but writes no RETURN movement.
    const productAfter = await withTenant(tenantId, (tx) =>
      tx.product.findUniqueOrThrow({ where: { id: productId } })
    );
    expect(Number(productAfter.quantity)).toBe(Number(productBefore.quantity) + 1);
    const movements = await withTenant(tenantId, (tx) =>
      tx.stockMovement.findMany({ where: { documentId: body.id, type: "RETURN" } })
    );
    expect(movements).toHaveLength(1);
    expect(Number(movements[0].quantityDelta)).toBe(1);
  });

  it("drops a bank reference for cash refunds", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([1]);
    const response = await POST(
      postRequest({
        originalDocumentId: receipt.id,
        lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }],
        refund: { method: "CASH", reference: "SHOULD-NOT-BE-SAVED" },
      })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.refund.method).toBe("CASH");
    expect(body.refund.reference).toBeNull();
  });

  it("replays an identical idempotent request without issuing a second return", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([2]);
    const payload = {
      originalDocumentId: receipt.id,
      idempotencyKey: `replay-key-${Date.now()}`,
      lines: [{ originalLineId: receipt.lines[0].id, quantity: 1, restock: true }],
      reason: "Wrong item",
      notes: "Customer brought it back",
      refund: { method: "BANK_TRANSFER", reference: "TRX-100" },
    };
    const first = await POST(postRequest(payload));
    expect(first.status).toBe(201);
    const created = await first.json();

    const tenantBefore = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const stockBefore = await withTenant(tenantId, (tx) =>
      tx.product.findUniqueOrThrow({ where: { id: productId } })
    );
    const movementsBefore = await withTenant(tenantId, (tx) =>
      tx.stockMovement.count({ where: { documentId: created.id } })
    );

    const replay = await POST(postRequest(payload));
    expect(replay.status).toBe(200);
    const replayed = await replay.json();
    expect(replayed.id).toBe(created.id);

    const tenantAfter = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenantAfter.nextCreditNoteNumber).toBe(tenantBefore.nextCreditNoteNumber);
    expect(tenantAfter.lastInvoiceHash).toBe(tenantBefore.lastInvoiceHash);
    const stockAfter = await withTenant(tenantId, (tx) =>
      tx.product.findUniqueOrThrow({ where: { id: productId } })
    );
    expect(Number(stockAfter.quantity)).toBe(Number(stockBefore.quantity));
    expect(
      await withTenant(tenantId, (tx) => tx.stockMovement.count({ where: { documentId: created.id } }))
    ).toBe(movementsBefore);
    expect(
      await withTenant(tenantId, (tx) => tx.refund.count({ where: { documentId: created.id } }))
    ).toBe(1);

    const conflict = await POST(
      postRequest({
        ...payload,
        lines: [{ originalLineId: receipt.lines[0].id, quantity: 1, restock: false }],
      })
    );
    expect(conflict.status).toBe(409);
  });

  it("final partial return reconciles to the original line total with no drift", { timeout: 20000 }, async () => {
    const response = await createReceipt(
      new Request("http://localhost/api/receipts", {
        method: "POST",
        body: JSON.stringify({
          customer: { name: "", vatId: "" },
          lines: [{ productId, quantity: "4", unitPrice: "22.50", discount: "10.00" }],
          paymentMethod: "CASH",
        }),
      })
    );
    const receipt = await response.json();
    const lineId = receipt.lines[0].id;

    const firstRes = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: lineId, quantity: 1 }] })
    );
    expect(firstRes.status).toBe(201);
    const firstBody = await firstRes.json();

    const finalRes = await POST(
      postRequest({ originalDocumentId: receipt.id, lines: [{ originalLineId: lineId, quantity: 3 }] })
    );
    expect(finalRes.status).toBe(201);
    const finalBody = await finalRes.json();

    expect(Number(firstBody.lines[0].lineTotal)).toBe(23);
    expect(Number(finalBody.lines[0].lineTotal)).toBe(69);
    expect(
      Math.round((Number(firstBody.grandTotal) + Number(finalBody.grandTotal)) * 100) / 100
    ).toBe(Number(receipt.grandTotal));
  });

  it("lists issued returns newest-first with original receipt, refund and issuer", { timeout: 20000 }, async () => {
    const receipt = await seedReceipt([1]);
    const createdRes = await POST(
      postRequest({
        originalDocumentId: receipt.id,
        lines: [{ originalLineId: receipt.lines[0].id, quantity: 1 }],
        reason: "Price correction",
        refund: { method: "CASH" },
      })
    );
    expect(createdRes.status).toBe(201);
    const created = await createdRes.json();

    const listResponse = await GET(
      new Request(`http://localhost/api/credit-notes?page=1&search=${receipt.number}`)
    );
    expect(listResponse.status).toBe(200);
    const list = await listResponse.json();
    const found = list.returns.find((row: { id: string }) => row.id === created.id);
    expect(found).toBeTruthy();
    expect(found.originalReceipt.number).toBe(receipt.number);
    expect(found.refund.method).toBe("CASH");
    expect(found.reason).toBe("Price correction");
    expect(found.issuedByEmail).toContain("@example.com");
  });
});
