import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/db/client";
import { GET as getProfile } from "@/app/api/suppliers/[id]/profile/route";
import { GET as getReceipts } from "@/app/api/suppliers/[id]/receipts/route";
import {
  GET as getPayments,
  POST as postPayment,
} from "@/app/api/suppliers/[id]/credit-payments/route";
import { GET as getStoredReceipt } from "@/app/api/supplier-credit-payments/[id]/receipt/route";
import { GET as listPurchaseReceipts } from "@/app/api/purchase-receipts/route";
import { PATCH as patchSupplier } from "@/app/api/suppliers/[id]/route";

let tenantId: string;
let otherTenantId: string;
let userId: string;
let otherUserId: string;
let userEmail: string;

let creditSupplierId: string;
let emptySupplierId: string;
let idemSupplierId: string;
let multiSupplierId: string;
let snapSupplierId: string;
let pageSupplierId: string;
let otherSupplierId: string;

let creditDocId: string;
let multiFirstDocId: string;
let multiSecondDocId: string;

let mockSession: { user: { tenantId: string; id: string; role: string } } | null = null;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

function ownerSession(tenant = tenantId, id = userId) {
  return { user: { tenantId: tenant, id, role: "OWNER" } };
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function postPaymentJson(supplierId: string, body: unknown) {
  return postPayment(
    new Request(`http://localhost/api/suppliers/${supplierId}/credit-payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    params(supplierId)
  );
}

async function seedPurchase(opts: {
  supplierId: string;
  total: string;
  method: "CASH" | "BANK" | "CREDIT";
  number: number;
  at: string;
  supplierReceiptNumber?: string;
  tenant?: string;
}) {
  const doc = await prisma.purchaseReceipt.create({
    data: {
      tenantId: opts.tenant ?? tenantId,
      number: opts.number,
      supplierId: opts.supplierId,
      supplierReceiptNumber: opts.supplierReceiptNumber ?? null,
      purchaseDate: new Date(opts.at),
      paymentMethod: opts.method,
      subtotal: opts.total,
      vatTotal: "0.00",
      grandTotal: opts.total,
      createdAt: new Date(opts.at),
    },
    select: { id: true },
  });
  return doc.id;
}

function validPayment(overrides: Record<string, unknown> = {}) {
  return {
    amount: "100.00",
    method: "CASH",
    note: null,
    generateReceipt: false,
    idempotencyKey: "valid-key",
    ...overrides,
  };
}

describe("supplier credit ledger API", () => {
  beforeAll(async () => {
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Supply Credit Test Co",
        tradeNameEn: "Supply Credit Test Shop",
        tradeNameAr: "متجر ائتمان الموردين",
        vatNumber: "300000000000211",
        crNumber: "2020202020",
        address: "Dammam",
        phone: "0130000000",
      },
    });
    tenantId = tenant.id;
    userEmail = `supplier-credit-route-test+${Date.now()}@example.com`;
    const user = await prisma.user.create({
      data: { tenantId, email: userEmail, passwordHash: "test-hash" },
    });
    userId = user.id;
    await prisma.settings.create({ data: { tenantId, defaultVatRate: 15 } });

    const otherTenant = await prisma.tenant.create({
      data: {
        legalName: "Other Supply Credit Co",
        tradeNameEn: "Other Supply Credit Shop",
        vatNumber: "300000000000212",
      },
    });
    otherTenantId = otherTenant.id;
    const otherUser = await prisma.user.create({
      data: {
        tenantId: otherTenantId,
        email: `supplier-credit-route-other+${Date.now()}@example.com`,
        passwordHash: "test-hash",
      },
    });
    otherUserId = otherUser.id;

    async function supplier(
      data: {
        name: string;
        phone?: string;
        vatId?: string;
        crNumber?: string;
        address?: string;
        isActive?: boolean;
      },
      tenant = tenantId
    ) {
      const created = await prisma.supplier.create({ data: { tenantId: tenant, ...data } });
      return created.id;
    }

    creditSupplierId = await supplier({
      name: "Full Flow Vendor",
      phone: "0502000001",
      vatId: "300000000000311",
      crNumber: "CR-311",
      address: "Dammam",
    });
    emptySupplierId = await supplier({ name: "No Credit Vendor", phone: "0502000002" });
    idemSupplierId = await supplier({ name: "Idempotent Vendor", phone: "0502000004" });
    multiSupplierId = await supplier({ name: "Multi Receipt Vendor", phone: "0502000005" });
    snapSupplierId = await supplier({
      name: "Snapshot Vendor",
      phone: "0502000007",
      vatId: "300000000000317",
      crNumber: "CR-317",
      address: "Old Address",
    });
    pageSupplierId = await supplier({ name: "Paged Vendor", phone: "0502000008" });
    otherSupplierId = await supplier(
      { name: "Other Tenant Vendor", phone: "0509999998", vatId: "300000000000399" },
      otherTenantId
    );

    creditDocId = await seedPurchase({
      supplierId: creditSupplierId,
      total: "1000.00",
      method: "CREDIT",
      number: 701,
      at: "2026-01-01T10:00:00.000Z",
      supplierReceiptNumber: "VENDOR-INV-701",
    });
    await seedPurchase({
      supplierId: creditSupplierId,
      total: "200.00",
      method: "BANK",
      number: 702,
      at: "2026-01-03T10:00:00.000Z",
    });

    await seedPurchase({
      supplierId: idemSupplierId,
      total: "1000.00",
      method: "CREDIT",
      number: 703,
      at: "2026-01-02T10:00:00.000Z",
    });

    // Deliberately numbered out of chronological order: #720 is older than #710.
    multiFirstDocId = await seedPurchase({
      supplierId: multiSupplierId,
      total: "1000.00",
      method: "CREDIT",
      number: 710,
      at: "2026-01-10T10:00:00.000Z",
    });
    multiSecondDocId = await seedPurchase({
      supplierId: multiSupplierId,
      total: "300.00",
      method: "CREDIT",
      number: 720,
      at: "2026-01-05T10:00:00.000Z",
    });

    await seedPurchase({
      supplierId: snapSupplierId,
      total: "1000.00",
      method: "CREDIT",
      number: 730,
      at: "2026-02-01T10:00:00.000Z",
    });

    // 11 receipts for pagination (PAGE_SIZE is 10), oldest #740 .. newest #750.
    for (let i = 0; i < 11; i += 1) {
      await seedPurchase({
        supplierId: pageSupplierId,
        total: "10.00",
        method: "CASH",
        number: 740 + i,
        at: new Date(Date.UTC(2026, 2, 1, 10, i)).toISOString(),
      });
    }

    await seedPurchase({
      supplierId: otherSupplierId,
      total: "500.00",
      method: "CREDIT",
      number: 701,
      at: "2026-01-01T10:00:00.000Z",
      tenant: otherTenantId,
    });
  }, 90000);

  afterAll(async () => {
    const tenantIds = { in: [tenantId, otherTenantId] };
    await prisma.supplierCreditPaymentReceipt.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.supplierCreditPaymentAllocation.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.supplierCreditPayment.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.stockMovement.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.purchaseReceiptLine.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.purchaseReceipt.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.supplier.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.user.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.settings.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.tenant.deleteMany({ where: { id: tenantIds } });
    await prisma.$disconnect();
  }, 90000);

  it("rejects unauthenticated requests across every supplier credit endpoint", { timeout: 60000 }, async () => {
    mockSession = null;
    const request = () => new Request("http://localhost/api/test");
    expect((await getProfile(request(), params(creditSupplierId))).status).toBe(401);
    expect((await getReceipts(request(), params(creditSupplierId))).status).toBe(401);
    expect((await getPayments(request(), params(creditSupplierId))).status).toBe(401);
    expect((await postPaymentJson(creditSupplierId, validPayment())).status).toBe(401);
    expect((await getStoredReceipt(request(), params("any-payment"))).status).toBe(401);
    mockSession = ownerSession();
  });

  it("returns 404 for unknown and other-tenant suppliers, and SUPPLIER_NOT_FOUND on payment", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    for (const id of ["00000000-0000-0000-0000-000000000000", otherSupplierId]) {
      const request = () => new Request("http://localhost/api/test");
      expect((await getProfile(request(), params(id))).status).toBe(404);
      expect((await getReceipts(request(), params(id))).status).toBe(404);
      expect((await getPayments(request(), params(id))).status).toBe(404);
    }

    const crossTenant = await postPaymentJson(
      otherSupplierId,
      validPayment({ idempotencyKey: "cross-tenant" })
    );
    expect(crossTenant.status).toBe(404);
    expect((await crossTenant.json()).code).toBe("SUPPLIER_NOT_FOUND");
  });

  it("summarizes purchases, credit purchases, outstanding credit and credit-only timeline", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const response = await getProfile(
      new Request("http://localhost/api/test"),
      params(creditSupplierId)
    );
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.supplier).toEqual({
      id: creditSupplierId,
      name: "Full Flow Vendor",
      vatId: "300000000000311",
      crNumber: "CR-311",
      phone: "0502000001",
      address: "Dammam",
      isActive: true,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(body.summary).toEqual({
      purchaseCount: 2,
      purchaseTotal: "1200.00",
      creditPurchasesTotal: "1000.00",
      creditReceiptCount: 1,
      openCreditReceiptCount: 1,
      paidTotal: "0.00",
      paymentCount: 0,
      outstanding: "1000.00",
      lastPurchaseAt: "2026-01-03T10:00:00.000Z",
      lastPurchaseNumber: 702,
      status: "open",
    });
    expect(body.timeline).toEqual([
      {
        id: `purchase:${creditDocId}`,
        kind: "PURCHASE",
        at: "2026-01-01T10:00:00.000Z",
        purchaseReceiptId: creditDocId,
        purchaseReceiptNumber: 701,
        amount: "1000.00",
        runningBalance: "1000.00",
      },
    ]);
    expect(body.timelineTotal).toBe(1);

    const receipts = await (
      await getReceipts(new Request("http://localhost/api/test"), params(creditSupplierId))
    ).json();
    expect(receipts.total).toBe(2);
    expect(receipts.page).toBe(1);
    expect(receipts.pageSize).toBe(10);
    expect(receipts.receipts).toMatchObject([
      {
        id: expect.any(String),
        number: 702,
        supplierReceiptNumber: null,
        purchaseDate: "2026-01-03T10:00:00.000Z",
        grandTotal: "200.00",
        paymentMethod: "BANK",
        itemCount: 0,
        creditRemaining: null,
        creditPaid: null,
      },
      {
        id: creditDocId,
        number: 701,
        supplierReceiptNumber: "VENDOR-INV-701",
        purchaseDate: "2026-01-01T10:00:00.000Z",
        grandTotal: "1000.00",
        paymentMethod: "CREDIT",
        itemCount: 0,
        creditRemaining: "1000.00",
        creditPaid: "0.00",
      },
    ]);
  });

  it("returns an empty profile and refuses payments for a supplier with no credit", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const response = await getProfile(
      new Request("http://localhost/api/test"),
      params(emptySupplierId)
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.summary).toEqual({
      purchaseCount: 0,
      purchaseTotal: "0.00",
      creditPurchasesTotal: "0.00",
      creditReceiptCount: 0,
      openCreditReceiptCount: 0,
      paidTotal: "0.00",
      paymentCount: 0,
      outstanding: "0.00",
      lastPurchaseAt: null,
      lastPurchaseNumber: null,
      status: "none",
    });
    expect(body.timeline).toEqual([]);

    const payment = await postPaymentJson(
      emptySupplierId,
      validPayment({ idempotencyKey: "no-credit-supplier" })
    );
    expect(payment.status).toBe(400);
    expect((await payment.json()).code).toBe("NO_OUTSTANDING_CREDIT");
  });

  it("validates payment request bodies before touching the ledger", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const cases: Array<[unknown, string, string?]> = [
      ["not json", "INVALID_JSON"],
      [{}, "INVALID_IDEMPOTENCY_KEY"],
      [validPayment({ idempotencyKey: "   " }), "INVALID_IDEMPOTENCY_KEY"],
      [validPayment({ amount: undefined }), "INVALID_AMOUNT", "required"],
      [validPayment({ amount: "abc" }), "INVALID_AMOUNT", "invalid"],
      [validPayment({ amount: "0" }), "INVALID_AMOUNT", "not_positive"],
      [validPayment({ amount: "1.005" }), "INVALID_AMOUNT", "too_many_decimals"],
      [validPayment({ method: "CREDIT" }), "INVALID_METHOD"],
      [validPayment({ method: "cash" }), "INVALID_METHOD"],
      [validPayment({ generateReceipt: "yes" }), "INVALID_GENERATE_RECEIPT"],
      [validPayment({ note: 42 }), "INVALID_NOTE"],
      [validPayment({ note: "n".repeat(201) }), "INVALID_NOTE"],
    ];
    for (const [body, code, reason] of cases) {
      const response = await postPaymentJson(creditSupplierId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      const json = await response.json();
      expect(json.code).toBe(code);
      if (reason) expect(json.reason).toBe(reason);
    }

    const tooLarge = await postPaymentJson(
      creditSupplierId,
      validPayment({ amount: "1000.01", idempotencyKey: "too-large" })
    );
    expect(tooLarge.status).toBe(400);
    const tooLargeBody = await tooLarge.json();
    expect(tooLargeBody.code).toBe("AMOUNT_EXCEEDS_OUTSTANDING");
    expect(tooLargeBody.error).toBe("Amount exceeds the outstanding credit of 1000.00 SAR");

    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { nextSupplierCreditPaymentNumber: true },
    });
    expect(tenant.nextSupplierCreditPaymentNumber).toBe(1);
  });

  it("records partial and full payments, allocates oldest-first, and clears the balance", { timeout: 60000 }, async () => {
    mockSession = ownerSession();

    // 1) Partial payment of 700 against 1,000 -> 300 remaining, receipt SP-0001.
    const firstRes = await postPaymentJson(
      creditSupplierId,
      validPayment({
        amount: "700",
        method: "CASH",
        note: "  First partial  ",
        generateReceipt: true,
        idempotencyKey: "flow-1",
      })
    );
    expect(firstRes.status).toBe(201);
    const first = await firstRes.json();
    expect(first.replayed).toBe(false);
    expect(first.receiptGenerated).toBe(true);
    expect(first.payment).toMatchObject({
      supplierId: creditSupplierId,
      amount: "700.00",
      method: "CASH",
      note: "First partial",
      remainingAfter: "300.00",
      allocations: [
        {
          purchaseReceiptId: creditDocId,
          purchaseReceiptNumber: 701,
          amount: "700.00",
        },
      ],
      receipt: {
        paymentId: first.payment.id,
        number: 1,
        receiptNumber: "SP-0001",
      },
    });
    expect(first.updatedReceipts).toEqual([
      { purchaseReceiptId: creditDocId, creditRemaining: "300.00", creditPaid: "700.00" },
    ]);
    expect(first.profile.summary).toMatchObject({
      outstanding: "300.00",
      paidTotal: "700.00",
      paymentCount: 1,
      openCreditReceiptCount: 1,
      status: "open",
    });
    expect(first.profile.timeline.map((e: { kind: string }) => e.kind)).toEqual([
      "PAYMENT",
      "PURCHASE",
    ]);

    // 2) Replaying the same payload + key returns the original payment (200).
    const replayRes = await postPaymentJson(
      creditSupplierId,
      validPayment({
        amount: "700.00",
        method: "CASH",
        note: "First partial",
        generateReceipt: true,
        idempotencyKey: "  flow-1  ",
      })
    );
    expect(replayRes.status).toBe(200);
    const replay = await replayRes.json();
    expect(replay.replayed).toBe(true);
    expect(replay.receiptGenerated).toBe(true);
    expect(replay.payment.id).toBe(first.payment.id);
    expect(replay.payment.receipt.receiptNumber).toBe("SP-0001");
    expect(replay.profile.summary).toMatchObject({
      paidTotal: "700.00",
      outstanding: "300.00",
      paymentCount: 1,
    });

    // 3) Reusing the key with a different payload is a conflict.
    for (const changed of [
      { amount: "100.00" },
      { method: "BANK" },
      { note: "Different note" },
      { generateReceipt: false },
    ]) {
      const conflict = await postPaymentJson(
        creditSupplierId,
        validPayment({
          amount: "700.00",
          method: "CASH",
          note: "First partial",
          generateReceipt: true,
          idempotencyKey: "flow-1",
          ...changed,
        })
      );
      expect(conflict.status, JSON.stringify(changed)).toBe(409);
      expect((await conflict.json()).code).toBe("IDEMPOTENCY_CONFLICT");
    }

    // 4) Another partial payment without a receipt does not consume a serial.
    const secondRes = await postPaymentJson(
      creditSupplierId,
      validPayment({
        amount: "150",
        method: "BANK",
        note: "Wire ref 88",
        generateReceipt: false,
        idempotencyKey: "flow-2",
      })
    );
    expect(secondRes.status).toBe(201);
    const second = await secondRes.json();
    expect(second.receiptGenerated).toBe(false);
    expect(second.payment).toMatchObject({
      amount: "150.00",
      method: "BANK",
      note: "Wire ref 88",
      remainingAfter: "150.00",
      receipt: null,
    });

    const missingReceipt = await getStoredReceipt(
      new Request("http://localhost/api/test"),
      params(second.payment.id)
    );
    expect(missingReceipt.status).toBe(404);

    // 5) Final payment clears the balance and takes the next serial SP-0002.
    const finalRes = await postPaymentJson(
      creditSupplierId,
      validPayment({
        amount: "150.00",
        method: "BANK",
        generateReceipt: true,
        idempotencyKey: "flow-3",
      })
    );
    expect(finalRes.status).toBe(201);
    const final = await finalRes.json();
    expect(final.receiptGenerated).toBe(true);
    expect(final.payment.receipt.receiptNumber).toBe("SP-0002");
    expect(final.payment.remainingAfter).toBe("0.00");
    expect(final.updatedReceipts).toEqual([
      { purchaseReceiptId: creditDocId, creditRemaining: "0.00", creditPaid: "1000.00" },
    ]);
    expect(final.profile.summary).toMatchObject({
      paidTotal: "1000.00",
      paymentCount: 3,
      outstanding: "0.00",
      openCreditReceiptCount: 0,
      status: "cleared",
    });

    // 6) Further payments are refused once the balance is cleared.
    const blocked = await postPaymentJson(
      creditSupplierId,
      validPayment({ amount: "1.00", idempotencyKey: "flow-4" })
    );
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).code).toBe("NO_OUTSTANDING_CREDIT");

    // 7) Payment history is newest first with running remaining balances.
    const payments = await (
      await getPayments(new Request("http://localhost/api/test"), params(creditSupplierId))
    ).json();
    expect(payments.total).toBe(3);
    expect(
      payments.payments.map(
        (p: {
          id: string;
          amount: string;
          remainingAfter: string;
          receipt: { receiptNumber: string } | null;
        }) => [p.id, p.amount, p.remainingAfter, p.receipt?.receiptNumber ?? null]
      )
    ).toEqual([
      [final.payment.id, "150.00", "0.00", "SP-0002"],
      [second.payment.id, "150.00", "150.00", null],
      [first.payment.id, "700.00", "300.00", "SP-0001"],
    ]);
  });

  it("stores the payment receipt snapshot with totals, allocations and business/supplier identity", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const payments = await (
      await getPayments(new Request("http://localhost/api/test"), params(creditSupplierId))
    ).json();
    const firstPayment = payments.payments.find(
      (p: { receipt: { receiptNumber: string } | null }) => p.receipt?.receiptNumber === "SP-0001"
    );
    expect(firstPayment).toBeDefined();

    const response = await getStoredReceipt(
      new Request("http://localhost/api/test"),
      params(firstPayment.id)
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.receipt).toMatchObject({
      paymentId: firstPayment.id,
      number: 1,
      receiptNumber: "SP-0001",
    });
    expect(body.receipt.snapshot).toEqual({
      version: 1,
      serial: 1,
      receiptNumber: "SP-0001",
      issuedAt: firstPayment.createdAt,
      business: {
        legalName: "Supply Credit Test Co",
        tradeNameEn: "Supply Credit Test Shop",
        tradeNameAr: "متجر ائتمان الموردين",
        vatNumber: "300000000000211",
        crNumber: "2020202020",
        phone: "0130000000",
        address: "Dammam",
      },
      supplier: {
        id: creditSupplierId,
        name: "Full Flow Vendor",
        vatId: "300000000000311",
        crNumber: "CR-311",
        phone: "0502000001",
        address: "Dammam",
      },
      payment: {
        id: firstPayment.id,
        amount: "700.00",
        method: "CASH",
        note: "First partial",
      },
      totals: {
        creditPurchases: "1000.00",
        totalPaid: "700.00",
        remainingAfter: "300.00",
      },
      allocations: [
        { purchaseReceiptId: creditDocId, purchaseReceiptNumber: 701, amount: "700.00" },
      ],
    });

    const unknown = await getStoredReceipt(
      new Request("http://localhost/api/test"),
      params("00000000-0000-0000-0000-000000000000")
    );
    expect(unknown.status).toBe(404);
  });

  it("applies a payment across multiple credit receipts oldest-first and keeps snapshots immutable", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    // multiSecond (#720, Jan 5) is older than multiFirst (#710, Jan 10).
    const res = await postPaymentJson(
      multiSupplierId,
      validPayment({
        amount: "1200.00",
        method: "CASH",
        generateReceipt: true,
        idempotencyKey: "multi-1",
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.receiptGenerated).toBe(true);
    expect(body.payment.receipt.receiptNumber).toBe("SP-0003");
    expect(body.payment.allocations).toEqual([
      { purchaseReceiptId: multiSecondDocId, purchaseReceiptNumber: 720, amount: "300.00" },
      { purchaseReceiptId: multiFirstDocId, purchaseReceiptNumber: 710, amount: "900.00" },
    ]);
    expect(body.payment.remainingAfter).toBe("100.00");
    expect(body.updatedReceipts).toHaveLength(2);
    expect(body.updatedReceipts).toEqual(
      expect.arrayContaining([
        { purchaseReceiptId: multiSecondDocId, creditRemaining: "0.00", creditPaid: "300.00" },
        { purchaseReceiptId: multiFirstDocId, creditRemaining: "100.00", creditPaid: "900.00" },
      ])
    );
    expect(body.profile.summary).toMatchObject({
      creditPurchasesTotal: "1300.00",
      paidTotal: "1200.00",
      outstanding: "100.00",
      openCreditReceiptCount: 1,
      status: "open",
    });

    const stored = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(body.payment.id))
    ).json();
    expect(stored.receipt.snapshot.totals).toEqual({
      creditPurchases: "1300.00",
      totalPaid: "1200.00",
      remainingAfter: "100.00",
    });
    const firstSnapshot = JSON.stringify(stored.receipt.snapshot);

    const rest = await postPaymentJson(
      multiSupplierId,
      validPayment({
        amount: "100",
        method: "BANK",
        generateReceipt: false,
        idempotencyKey: "multi-2",
      })
    );
    expect(rest.status).toBe(201);
    const restBody = await rest.json();
    expect(restBody.payment.allocations).toEqual([
      { purchaseReceiptId: multiFirstDocId, purchaseReceiptNumber: 710, amount: "100.00" },
    ]);
    expect(restBody.profile.summary).toMatchObject({
      outstanding: "0.00",
      paidTotal: "1300.00",
      openCreditReceiptCount: 0,
      status: "cleared",
    });

    const storedAgain = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(body.payment.id))
    ).json();
    expect(JSON.stringify(storedAgain.receipt.snapshot)).toBe(firstSnapshot);
  });

  it("keeps stored receipt snapshots immutable when the supplier is edited", { timeout: 60000 }, async () => {
    mockSession = ownerSession();

    const renameFirst = await patchSupplier(
      new Request(`http://localhost/api/suppliers/${snapSupplierId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Renamed Snapshot Vendor",
          address: "New Address",
          vatId: "300000000000317",
          phone: "050 200 0007",
        }),
      }),
      params(snapSupplierId)
    );
    expect(renameFirst.status).toBe(200);
    expect((await renameFirst.json()).phone).toBe("0502000007");

    const firstRes = await postPaymentJson(
      snapSupplierId,
      validPayment({
        amount: "400",
        method: "BANK",
        note: "First",
        generateReceipt: true,
        idempotencyKey: "snap-1",
      })
    );
    expect(firstRes.status).toBe(201);
    const first = await firstRes.json();
    expect(first.payment.receipt.receiptNumber).toBe("SP-0004");
    const firstReceipt = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(first.payment.id))
    ).json();
    expect(firstReceipt.receipt.snapshot.supplier).toEqual({
      id: snapSupplierId,
      name: "Renamed Snapshot Vendor",
      vatId: "300000000000317",
      crNumber: "CR-317",
      phone: "0502000007",
      address: "New Address",
    });
    const frozen = JSON.stringify(firstReceipt.receipt.snapshot);

    const renameSecond = await patchSupplier(
      new Request(`http://localhost/api/suppliers/${snapSupplierId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Final Snapshot Vendor", address: "Final Address" }),
      }),
      params(snapSupplierId)
    );
    expect(renameSecond.status).toBe(200);

    const secondRes = await postPaymentJson(
      snapSupplierId,
      validPayment({
        amount: "100",
        method: "CASH",
        note: "Second",
        generateReceipt: true,
        idempotencyKey: "snap-2",
      })
    );
    expect(secondRes.status).toBe(201);
    const second = await secondRes.json();
    expect(second.payment.receipt.receiptNumber).toBe("SP-0005");
    expect(second.profile.supplier.name).toBe("Final Snapshot Vendor");

    const firstAgain = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(first.payment.id))
    ).json();
    expect(JSON.stringify(firstAgain.receipt.snapshot)).toBe(frozen);
  });

  it("paginates receipt history and lists all supplier receipts with search by VAT ID", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const firstPage = await getReceipts(
      new Request(`http://localhost/api/suppliers/${pageSupplierId}/receipts?page=1`),
      params(pageSupplierId)
    );
    const firstBody = await firstPage.json();
    expect(firstBody.total).toBe(11);
    expect(firstBody.pageSize).toBe(10);
    expect(firstBody.receipts).toHaveLength(10);
    expect(firstBody.receipts[0].number).toBe(750);
    expect(firstBody.receipts[9].number).toBe(741);

    const secondPage = await getReceipts(
      new Request(`http://localhost/api/suppliers/${pageSupplierId}/receipts?page=2`),
      params(pageSupplierId)
    );
    const secondBody = await secondPage.json();
    expect(secondBody.page).toBe(2);
    expect(secondBody.receipts.map((r: { number: number }) => r.number)).toEqual([740]);

    const byVat = await listPurchaseReceipts(
      new Request("http://localhost/api/purchase-receipts?search=000000000311")
    );
    expect(byVat.status).toBe(200);
    const byVatBody = await byVat.json();
    expect(byVatBody.total).toBe(2);
    expect(byVatBody.receipts.map((r: { number: number }) => r.number)).toEqual([702, 701]);
    expect(byVatBody.receipts[1]).toMatchObject({
      supplierId: creditSupplierId,
      supplierName: "Full Flow Vendor",
      supplierVatId: "300000000000311",
      supplierReceiptNumber: "VENDOR-INV-701",
      paymentMethod: "CREDIT",
      createdAt: "2026-01-01T10:00:00.000Z",
      updatedAt: expect.any(String),
    });
    expect(Number(byVatBody.receipts[1].grandTotal)).toBe(1000);

    const byName = await listPurchaseReceipts(
      new Request("http://localhost/api/purchase-receipts?search=full%20flow")
    );
    expect((await byName.json()).total).toBe(2);

    const bySupplierReceiptNumber = await listPurchaseReceipts(
      new Request("http://localhost/api/purchase-receipts?search=VENDOR-INV")
    );
    expect((await bySupplierReceiptNumber.json()).total).toBe(1);
  });

  it("isolates profiles, receipts and stored payment receipts between tenants", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const payments = await (
      await getPayments(new Request("http://localhost/api/test"), params(creditSupplierId))
    ).json();
    const paidPaymentId = payments.payments[0].id;

    mockSession = ownerSession(otherTenantId, otherUserId);
    const request = () => new Request("http://localhost/api/test");
    expect((await getProfile(request(), params(creditSupplierId))).status).toBe(404);
    expect((await getReceipts(request(), params(creditSupplierId))).status).toBe(404);
    expect((await getPayments(request(), params(creditSupplierId))).status).toBe(404);
    expect((await getStoredReceipt(request(), params(paidPaymentId))).status).toBe(404);

    const own = await getProfile(request(), params(otherSupplierId));
    expect(own.status).toBe(200);
    const ownBody = await own.json();
    expect(ownBody.supplier.id).toBe(otherSupplierId);
    expect(ownBody.summary.outstanding).toBe("500.00");

    mockSession = ownerSession();
  });
});
