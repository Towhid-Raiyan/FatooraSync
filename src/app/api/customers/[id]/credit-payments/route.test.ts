import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/db/client";
import { GET as getProfile } from "@/app/api/customers/[id]/profile/route";
import { GET as getReceipts } from "@/app/api/customers/[id]/receipts/route";
import {
  GET as getPayments,
  POST as postPayment,
} from "@/app/api/customers/[id]/credit-payments/route";
import { GET as getStoredReceipt } from "@/app/api/credit-payments/[id]/receipt/route";
import { PATCH as patchCustomer, DELETE as deleteCustomer } from "@/app/api/customers/[id]/route";
import { POST as createReceipt } from "@/app/api/receipts/route";
import type { ReceiptPaymentMethod } from "@/lib/receipts/payment-method";

let tenantId: string;
let otherTenantId: string;
let userId: string;
let otherUserId: string;
let userEmail: string;
let productId: string;

let creditCustomerId: string;
let emptyCustomerId: string;
let walkInId: string;
let inactiveCustomerId: string;
let idemCustomerId: string;
let multiCustomerId: string;
let oldestCustomerId: string;
let snapCustomerId: string;
let pageCustomerId: string;
let pagePaymentsCustomerId: string;
let e2eCustomerId: string;
let otherCustomerId: string;

let creditSaleDocId: string;
let multiFirstDocId: string;
let multiSecondDocId: string;
let oldestEarlierDocId: string;
let oldestLaterDocId: string;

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

async function postPaymentJson(customerId: string, body: unknown) {
  return postPayment(
    new Request(`http://localhost/api/customers/${customerId}/credit-payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    params(customerId)
  );
}

async function seedSale(opts: {
  customerId: string;
  total: string;
  method: ReceiptPaymentMethod | null;
  number: number;
  at: string;
  quantity?: string;
}) {
  const doc = await prisma.document.create({
    data: {
      tenantId,
      type: "SALES_RECEIPT",
      number: opts.number,
      customerId: opts.customerId,
      subtotal: opts.total,
      vatTotal: "0.00",
      grandTotal: opts.total,
      paymentMethod: opts.method,
      createdAt: new Date(opts.at),
      ...(opts.quantity
        ? {
            lines: {
              create: [
                {
                  tenantId,
                  productId,
                  productName: "Widget",
                  quantity: opts.quantity,
                  unitPrice: opts.total,
                  discount: "0.00",
                  vatRate: "15.00",
                  lineSubtotal: opts.total,
                  lineVat: "0.00",
                  lineTotal: opts.total,
                },
              ],
            },
          }
        : {}),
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

describe("customer credit ledger API", () => {
  beforeAll(async () => {
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Credit Test Co",
        tradeNameEn: "Credit Test Shop",
        tradeNameAr: "متجر الائتمان",
        vatNumber: "300000000000201",
        crNumber: "1010101010",
        address: "Riyadh",
        phone: "0110000000",
      },
    });
    tenantId = tenant.id;
    userEmail = `credit-route-test+${Date.now()}@example.com`;
    const user = await prisma.user.create({
      data: { tenantId, email: userEmail, passwordHash: "test-hash" },
    });
    userId = user.id;
    await prisma.settings.create({ data: { tenantId, defaultVatRate: 15 } });

    const otherTenant = await prisma.tenant.create({
      data: {
        legalName: "Other Credit Co",
        tradeNameEn: "Other Credit Shop",
        vatNumber: "300000000000202",
      },
    });
    otherTenantId = otherTenant.id;
    const otherUser = await prisma.user.create({
      data: {
        tenantId: otherTenantId,
        email: `credit-route-other+${Date.now()}@example.com`,
        passwordHash: "test-hash",
      },
    });
    otherUserId = otherUser.id;

    async function customer(
      data: {
        name: string;
        phone?: string;
        vatId?: string;
        crNumber?: string;
        address?: string;
        isWalkIn?: boolean;
        isActive?: boolean;
      },
      tenant = tenantId
    ) {
      const created = await prisma.customer.create({ data: { tenantId: tenant, ...data } });
      return created.id;
    }

    creditCustomerId = await customer({
      name: "Full Flow Buyer",
      phone: "0501000001",
      vatId: "300000000000301",
      crNumber: "CR-301",
      address: "Riyadh",
    });
    emptyCustomerId = await customer({ name: "No Credit Buyer", phone: "0501000002" });
    walkInId = await customer({ name: "Walk-in Customer", isWalkIn: true });
    inactiveCustomerId = await customer({
      name: "Dormant Buyer",
      phone: "0501000003",
      isActive: false,
    });
    idemCustomerId = await customer({ name: "Idempotent Buyer", phone: "0501000004" });
    multiCustomerId = await customer({ name: "Multi Receipt Buyer", phone: "0501000005" });
    oldestCustomerId = await customer({ name: "Oldest First Buyer", phone: "0501000006" });
    snapCustomerId = await customer({
      name: "Snapshot Buyer",
      phone: "0501000007",
      vatId: "300000000000307",
      crNumber: "CR-307",
      address: "Old Address",
    });
    pageCustomerId = await customer({ name: "Paged Receipts Buyer", phone: "0501000008" });
    pagePaymentsCustomerId = await customer({ name: "Paged Payments Buyer", phone: "0501000009" });
    e2eCustomerId = await customer({ name: "End To End Buyer", phone: "0501000010" });
    otherCustomerId = await customer({ name: "Other Tenant Buyer", phone: "0509999999" }, otherTenantId);

    const product = await prisma.product.create({
      data: { tenantId, nameEn: "Widget", unitPrice: 100, quantity: 50 },
      select: { id: true },
    });
    productId = product.id;

    // Full-flow customer: one credit sale, one cash sale, and a credit note
    // (which must not count as a purchase or change the credit balance).
    creditSaleDocId = await seedSale({
      customerId: creditCustomerId,
      total: "1000.00",
      method: "CREDIT",
      number: 501,
      at: "2026-01-01T10:00:00.000Z",
      quantity: "2",
    });
    await seedSale({
      customerId: creditCustomerId,
      total: "200.00",
      method: "CASH",
      number: 502,
      at: "2026-01-03T10:00:00.000Z",
      quantity: "1",
    });
    await prisma.document.create({
      data: {
        tenantId,
        type: "CREDIT_NOTE",
        number: 601,
        customerId: creditCustomerId,
        creditNoteOfDocumentId: creditSaleDocId,
        subtotal: "300.00",
        vatTotal: "0.00",
        grandTotal: "300.00",
        reason: "Return",
        createdAt: new Date("2026-01-04T10:00:00.000Z"),
      },
    });

    await seedSale({
      customerId: idemCustomerId,
      total: "1000.00",
      method: "CREDIT",
      number: 503,
      at: "2026-01-02T10:00:00.000Z",
    });

    multiFirstDocId = await seedSale({
      customerId: multiCustomerId,
      total: "1000.00",
      method: "CREDIT",
      number: 504,
      at: "2026-01-02T10:00:00.000Z",
    });
    multiSecondDocId = await seedSale({
      customerId: multiCustomerId,
      total: "300.00",
      method: "CREDIT",
      number: 505,
      at: "2026-01-03T10:00:00.000Z",
    });

    // Deliberately numbered out of chronological order: #520 is older than #510.
    oldestLaterDocId = await seedSale({
      customerId: oldestCustomerId,
      total: "400.00",
      method: "CREDIT",
      number: 510,
      at: "2026-01-10T10:00:00.000Z",
    });
    oldestEarlierDocId = await seedSale({
      customerId: oldestCustomerId,
      total: "300.00",
      method: "CREDIT",
      number: 520,
      at: "2026-01-05T10:00:00.000Z",
    });

    await seedSale({
      customerId: inactiveCustomerId,
      total: "250.00",
      method: "CREDIT",
      number: 506,
      at: "2026-01-04T10:00:00.000Z",
    });

    await seedSale({
      customerId: snapCustomerId,
      total: "1000.00",
      method: "CREDIT",
      number: 530,
      at: "2026-02-01T10:00:00.000Z",
    });

    // 11 receipts for pagination (PAGE_SIZE is 10), oldest #540 .. newest #550.
    for (let i = 0; i < 11; i += 1) {
      await seedSale({
        customerId: pageCustomerId,
        total: "10.00",
        method: "CASH",
        number: 540 + i,
        at: new Date(Date.UTC(2026, 2, 1, 10, i)).toISOString(),
      });
    }

    // One credit sale with 11 seeded payments for payment-history pagination.
    await seedSale({
      customerId: pagePaymentsCustomerId,
      total: "5000.00",
      method: "CREDIT",
      number: 560,
      at: "2026-03-01T10:00:00.000Z",
    });
    await prisma.creditPayment.createMany({
      data: Array.from({ length: 11 }, (_, index) => ({
        tenantId,
        customerId: pagePaymentsCustomerId,
        amount: "100.00",
        method: "CASH" as const,
        idempotencyKey: `seed-page-${index + 1}`,
        createdByUserId: userId,
        createdAt: new Date(Date.UTC(2026, 3, 1, 10, index)),
      })),
    });
  }, 90000);

  afterAll(async () => {
    const tenantIds = { in: [tenantId, otherTenantId] };
    await prisma.creditPaymentReceipt.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.creditPaymentAllocation.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.creditPayment.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.stockMovement.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.documentLine.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.document.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.product.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.customer.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.user.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.settings.deleteMany({ where: { tenantId: tenantIds } });
    await prisma.tenant.deleteMany({ where: { id: tenantIds } });
    await prisma.$disconnect();
  }, 90000);

  it("rejects unauthenticated requests across every credit endpoint", { timeout: 60000 }, async () => {
    mockSession = null;
    const request = () => new Request("http://localhost/api/test");
    expect((await getProfile(request(), params(creditCustomerId))).status).toBe(401);
    expect((await getReceipts(request(), params(creditCustomerId))).status).toBe(401);
    expect((await getPayments(request(), params(creditCustomerId))).status).toBe(401);
    expect((await postPaymentJson(creditCustomerId, validPayment())).status).toBe(401);
    expect((await getStoredReceipt(request(), params("any-payment"))).status).toBe(401);
    mockSession = ownerSession();
  });

  it("returns 404 for walk-in, unknown, and other-tenant customers and blocks walk-in payments", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    for (const id of [walkInId, "00000000-0000-0000-0000-000000000000", otherCustomerId]) {
      const request = () => new Request("http://localhost/api/test");
      expect((await getProfile(request(), params(id))).status).toBe(404);
      expect((await getReceipts(request(), params(id))).status).toBe(404);
      expect((await getPayments(request(), params(id))).status).toBe(404);
    }

    const walkIn = await postPaymentJson(walkInId, validPayment({ idempotencyKey: "walk-in" }));
    expect(walkIn.status).toBe(400);
    expect((await walkIn.json()).code).toBe("WALK_IN_NOT_ALLOWED");

    const crossTenant = await postPaymentJson(
      otherCustomerId,
      validPayment({ idempotencyKey: "cross-tenant" })
    );
    expect(crossTenant.status).toBe(404);
    expect((await crossTenant.json()).code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("summarizes purchases, credit sales, outstanding credit and credit-only timeline", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const response = await getProfile(
      new Request("http://localhost/api/test"),
      params(creditCustomerId)
    );
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.customer).toEqual({
      id: creditCustomerId,
      name: "Full Flow Buyer",
      vatId: "300000000000301",
      crNumber: "CR-301",
      phone: "0501000001",
      address: "Riyadh",
      isActive: true,
      isWalkIn: false,
      createdAt: expect.any(String),
    });
    expect(body.summary).toEqual({
      purchaseCount: 2,
      purchaseTotal: "1200.00",
      creditSalesTotal: "1000.00",
      creditReceiptCount: 1,
      openCreditReceiptCount: 1,
      paidTotal: "0.00",
      paymentCount: 0,
      outstanding: "1000.00",
      lastPurchaseAt: "2026-01-03T10:00:00.000Z",
      lastPurchaseNumber: 502,
      status: "open",
    });
    expect(body.timeline).toEqual([
      {
        id: `sale:${creditSaleDocId}`,
        kind: "SALE",
        at: "2026-01-01T10:00:00.000Z",
        documentId: creditSaleDocId,
        documentNumber: 501,
        amount: "1000.00",
        runningBalance: "1000.00",
      },
    ]);
    expect(body.timelineTotal).toBe(1);
  });

  it("returns an empty profile for a customer with no credit activity", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const response = await getProfile(
      new Request("http://localhost/api/test"),
      params(emptyCustomerId)
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.summary).toEqual({
      purchaseCount: 0,
      purchaseTotal: "0.00",
      creditSalesTotal: "0.00",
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
    expect(body.timelineTotal).toBe(0);

    const payment = await postPaymentJson(
      emptyCustomerId,
      validPayment({ idempotencyKey: "no-credit-customer" })
    );
    expect(payment.status).toBe(400);
    expect((await payment.json()).code).toBe("NO_OUTSTANDING_CREDIT");
  });

  it("lists a customer's receipts newest first with payment-method badges and credit balances", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const response = await getReceipts(
      new Request(`http://localhost/api/customers/${creditCustomerId}/receipts`),
      params(creditCustomerId)
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.total).toBe(2);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(10);
    expect(body.receipts).toEqual([
      {
        id: expect.any(String),
        number: 502,
        createdAt: "2026-01-03T10:00:00.000Z",
        grandTotal: "200.00",
        paymentMethod: "CASH",
        itemCount: 1,
        creditRemaining: null,
        creditPaid: null,
      },
      {
        id: creditSaleDocId,
        number: 501,
        createdAt: "2026-01-01T10:00:00.000Z",
        grandTotal: "1000.00",
        paymentMethod: "CREDIT",
        itemCount: 2,
        creditRemaining: "1000.00",
        creditPaid: "0.00",
      },
    ]);

    const beyond = await getReceipts(
      new Request(`http://localhost/api/customers/${creditCustomerId}/receipts?page=2`),
      params(creditCustomerId)
    );
    const beyondBody = await beyond.json();
    expect(beyondBody.receipts).toEqual([]);
    expect(beyondBody.total).toBe(2);
    expect(beyondBody.page).toBe(2);

    const invalid = await getReceipts(
      new Request(`http://localhost/api/customers/${creditCustomerId}/receipts?page=abc`),
      params(creditCustomerId)
    );
    expect((await invalid.json()).page).toBe(1);
  });

  it("paginates receipt history per customer", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const first = await getReceipts(
      new Request(`http://localhost/api/customers/${pageCustomerId}/receipts?page=1`),
      params(pageCustomerId)
    );
    const firstBody = await first.json();
    expect(firstBody.total).toBe(11);
    expect(firstBody.page).toBe(1);
    expect(firstBody.pageSize).toBe(10);
    expect(firstBody.receipts).toHaveLength(10);
    expect(firstBody.receipts[0].number).toBe(550);
    expect(firstBody.receipts[9].number).toBe(541);

    const second = await getReceipts(
      new Request(`http://localhost/api/customers/${pageCustomerId}/receipts?page=2`),
      params(pageCustomerId)
    );
    const secondBody = await second.json();
    expect(secondBody.page).toBe(2);
    expect(secondBody.receipts.map((r: { number: number }) => r.number)).toEqual([540]);
  });

  it("validates payment request bodies before touching the ledger", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const cases: Array<[unknown, string, string?]> = [
      ["not json", "INVALID_JSON"],
      [{}, "INVALID_IDEMPOTENCY_KEY"],
      [validPayment({ idempotencyKey: "   " }), "INVALID_IDEMPOTENCY_KEY"],
      [validPayment({ idempotencyKey: "k".repeat(101) }), "INVALID_IDEMPOTENCY_KEY"],
      [validPayment({ amount: undefined }), "INVALID_AMOUNT", "required"],
      [validPayment({ amount: "" }), "INVALID_AMOUNT", "required"],
      [validPayment({ amount: "abc" }), "INVALID_AMOUNT", "invalid"],
      [validPayment({ amount: "0" }), "INVALID_AMOUNT", "not_positive"],
      [validPayment({ amount: "-5" }), "INVALID_AMOUNT", "not_positive"],
      [validPayment({ amount: "1.005" }), "INVALID_AMOUNT", "too_many_decimals"],
      [validPayment({ amount: "99999999999999" }), "INVALID_AMOUNT", "too_large"],
      [validPayment({ method: "CREDIT" }), "INVALID_METHOD"],
      [validPayment({ method: "cash" }), "INVALID_METHOD"],
      [validPayment({ generateReceipt: "yes" }), "INVALID_GENERATE_RECEIPT"],
      [validPayment({ note: 42 }), "INVALID_NOTE"],
      [validPayment({ note: "n".repeat(201) }), "INVALID_NOTE"],
    ];
    for (const [body, code, reason] of cases) {
      const response = await postPaymentJson(creditCustomerId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      const json = await response.json();
      expect(json.code).toBe(code);
      if (reason) expect(json.reason).toBe(reason);
    }

    const nonObject = await postPaymentJson(creditCustomerId, []);
    expect(nonObject.status).toBe(400);
    expect((await nonObject.json()).code).toBe("INVALID_JSON");

    const tooLarge = await postPaymentJson(
      creditCustomerId,
      validPayment({ amount: "1000.01", idempotencyKey: "too-large" })
    );
    expect(tooLarge.status).toBe(400);
    const tooLargeBody = await tooLarge.json();
    expect(tooLargeBody.code).toBe("AMOUNT_EXCEEDS_OUTSTANDING");
    expect(tooLargeBody.error).toBe("Amount exceeds the outstanding credit of 1000.00 SAR");

    // None of the rejected requests may have written anything.
    const payments = await getPayments(
      new Request("http://localhost/api/test"),
      params(creditCustomerId)
    );
    expect((await payments.json()).total).toBe(0);
    const profile = await (
      await getProfile(new Request("http://localhost/api/test"), params(creditCustomerId))
    ).json();
    expect(profile.summary.outstanding).toBe("1000.00");
    expect(profile.summary.nextCreditPaymentNumber).toBeUndefined();
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { nextCreditPaymentNumber: true },
    });
    expect(tenant.nextCreditPaymentNumber).toBe(1);
  });

  it("records partial and full payments, allocates oldest-first, and clears the balance", { timeout: 60000 }, async () => {
    mockSession = ownerSession();

    // 1) Partial payment of 700 against 1,000 -> 300 remaining, receipt CP-0001.
    const firstRes = await postPaymentJson(
      creditCustomerId,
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
      customerId: creditCustomerId,
      amount: "700.00",
      method: "CASH",
      note: "First partial",
      remainingAfter: "300.00",
      createdByEmail: userEmail,
      allocations: [
        { documentId: creditSaleDocId, documentNumber: 501, amount: "700.00" },
      ],
      receipt: {
        paymentId: first.payment.id,
        number: 1,
        receiptNumber: "CP-0001",
      },
    });
    expect(first.updatedReceipts).toEqual([
      { documentId: creditSaleDocId, creditRemaining: "300.00", creditPaid: "700.00" },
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
      "SALE",
    ]);
    expect(first.profile.timeline[0]).toMatchObject({
      kind: "PAYMENT",
      paymentId: first.payment.id,
      amount: "700.00",
      method: "CASH",
      note: "First partial",
      runningBalance: "300.00",
      allocations: [{ documentId: creditSaleDocId, documentNumber: 501, amount: "700.00" }],
      receipt: { receiptNumber: "CP-0001" },
    });
    expect(first.profile.timeline[1]).toMatchObject({
      kind: "SALE",
      documentNumber: 501,
      runningBalance: "1000.00",
    });
    expect(first.profile.timelineTotal).toBe(2);

    // 2) Replaying the same payload + key returns the original payment (200).
    const replayRes = await postPaymentJson(
      creditCustomerId,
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
    expect(replay.payment.receipt.receiptNumber).toBe("CP-0001");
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
        creditCustomerId,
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
      creditCustomerId,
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
      allocations: [{ documentId: creditSaleDocId, documentNumber: 501, amount: "150.00" }],
    });
    expect(second.profile.summary).toMatchObject({
      outstanding: "150.00",
      paidTotal: "850.00",
      paymentCount: 2,
      status: "open",
    });

    // The payment without a stored receipt has no receipt to fetch.
    const missingReceipt = await getStoredReceipt(
      new Request("http://localhost/api/test"),
      params(second.payment.id)
    );
    expect(missingReceipt.status).toBe(404);

    // 5) Final payment clears the balance and takes the next serial CP-0002.
    const finalRes = await postPaymentJson(
      creditCustomerId,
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
    expect(final.payment.receipt.receiptNumber).toBe("CP-0002");
    expect(final.payment.allocations).toEqual([
      { documentId: creditSaleDocId, documentNumber: 501, amount: "150.00" },
    ]);
    expect(final.payment.remainingAfter).toBe("0.00");
    expect(final.updatedReceipts).toEqual([
      { documentId: creditSaleDocId, creditRemaining: "0.00", creditPaid: "1000.00" },
    ]);
    expect(final.profile.summary).toEqual({
      purchaseCount: 2,
      purchaseTotal: "1200.00",
      creditSalesTotal: "1000.00",
      creditReceiptCount: 1,
      openCreditReceiptCount: 0,
      paidTotal: "1000.00",
      paymentCount: 3,
      outstanding: "0.00",
      lastPurchaseAt: "2026-01-03T10:00:00.000Z",
      lastPurchaseNumber: 502,
      status: "cleared",
    });

    // 6) Further payments are refused once the balance is cleared.
    const blocked = await postPaymentJson(
      creditCustomerId,
      validPayment({ amount: "1.00", idempotencyKey: "flow-4" })
    );
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).code).toBe("NO_OUTSTANDING_CREDIT");

    // 7) Receipt history reflects the cleared credit receipt, badge unchanged.
    const receipts = await (
      await getReceipts(new Request("http://localhost/api/test"), params(creditCustomerId))
    ).json();
    expect(receipts.receipts[1]).toMatchObject({
      number: 501,
      paymentMethod: "CREDIT",
      creditRemaining: "0.00",
      creditPaid: "1000.00",
    });
    expect(receipts.receipts[0]).toMatchObject({
      number: 502,
      paymentMethod: "CASH",
      creditRemaining: null,
      creditPaid: null,
    });

    // 8) Payment history is newest first with running remaining balances.
    const payments = await (
      await getPayments(new Request("http://localhost/api/test"), params(creditCustomerId))
    ).json();
    expect(payments.total).toBe(3);
    expect(payments.page).toBe(1);
    expect(payments.pageSize).toBe(10);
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
      [final.payment.id, "150.00", "0.00", "CP-0002"],
      [second.payment.id, "150.00", "150.00", null],
      [first.payment.id, "700.00", "300.00", "CP-0001"],
    ]);

    // 9) Credit timeline is newest first and excludes the cash sale / credit note.
    const profile = await (
      await getProfile(new Request("http://localhost/api/test"), params(creditCustomerId))
    ).json();
    expect(profile.timelineTotal).toBe(4);
    expect(
      profile.timeline.map((event: { kind: string; runningBalance: string }) => [
        event.kind,
        event.runningBalance,
      ])
    ).toEqual([
      ["PAYMENT", "0.00"],
      ["PAYMENT", "150.00"],
      ["PAYMENT", "300.00"],
      ["SALE", "1000.00"],
    ]);
  });

  it("stores the payment receipt snapshot with totals, allocations and business/customer identity", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const payments = await (
      await getPayments(new Request("http://localhost/api/test"), params(creditCustomerId))
    ).json();
    const firstPayment = payments.payments.find(
      (p: { receipt: { receiptNumber: string } | null }) => p.receipt?.receiptNumber === "CP-0001"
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
      receiptNumber: "CP-0001",
    });
    expect(body.receipt.snapshot).toEqual({
      version: 1,
      serial: 1,
      receiptNumber: "CP-0001",
      issuedAt: firstPayment.createdAt,
      business: {
        legalName: "Credit Test Co",
        tradeNameEn: "Credit Test Shop",
        tradeNameAr: "متجر الائتمان",
        vatNumber: "300000000000201",
        crNumber: "1010101010",
        phone: "0110000000",
        address: "Riyadh",
      },
      customer: {
        id: creditCustomerId,
        name: "Full Flow Buyer",
        vatId: "300000000000301",
        crNumber: "CR-301",
        phone: "0501000001",
        address: "Riyadh",
      },
      payment: {
        id: firstPayment.id,
        amount: "700.00",
        method: "CASH",
        note: "First partial",
      },
      totals: {
        creditSales: "1000.00",
        totalReceived: "700.00",
        remainingAfter: "300.00",
      },
      allocations: [
        { documentId: creditSaleDocId, documentNumber: 501, amount: "700.00" },
      ],
    });

    const unknown = await getStoredReceipt(
      new Request("http://localhost/api/test"),
      params("00000000-0000-0000-0000-000000000000")
    );
    expect(unknown.status).toBe(404);
  });

  it("applies a payment across multiple credit receipts oldest-first", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const res = await postPaymentJson(
      multiCustomerId,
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
    expect(body.payment.receipt.receiptNumber).toBe("CP-0003");
    expect(body.payment.allocations).toEqual([
      { documentId: multiFirstDocId, documentNumber: 504, amount: "1000.00" },
      { documentId: multiSecondDocId, documentNumber: 505, amount: "200.00" },
    ]);
    expect(body.payment.remainingAfter).toBe("100.00");
    expect(body.updatedReceipts).toEqual([
      { documentId: multiFirstDocId, creditRemaining: "0.00", creditPaid: "1000.00" },
      { documentId: multiSecondDocId, creditRemaining: "100.00", creditPaid: "200.00" },
    ]);
    expect(body.profile.summary).toMatchObject({
      creditSalesTotal: "1300.00",
      paidTotal: "1200.00",
      outstanding: "100.00",
      openCreditReceiptCount: 1,
      paymentCount: 1,
      status: "open",
    });

    // Stored snapshot records the split and totals at the time of payment.
    const stored = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(body.payment.id))
    ).json();
    expect(stored.receipt.receiptNumber).toBe("CP-0003");
    expect(stored.receipt.snapshot.totals).toEqual({
      creditSales: "1300.00",
      totalReceived: "1200.00",
      remainingAfter: "100.00",
    });
    expect(stored.receipt.snapshot.allocations).toEqual([
      { documentId: multiFirstDocId, documentNumber: 504, amount: "1000.00" },
      { documentId: multiSecondDocId, documentNumber: 505, amount: "200.00" },
    ]);
    const firstSnapshot = JSON.stringify(stored.receipt.snapshot);

    const receipts = await (
      await getReceipts(new Request("http://localhost/api/test"), params(multiCustomerId))
    ).json();
    expect(receipts.receipts).toMatchObject([
      { number: 505, creditRemaining: "100.00", creditPaid: "200.00" },
      { number: 504, creditRemaining: "0.00", creditPaid: "1000.00" },
    ]);

    // Paying the rest (without a receipt) clears the balance; the older
    // receipt snapshot must not be rewritten by the later payment.
    const rest = await postPaymentJson(
      multiCustomerId,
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
      { documentId: multiSecondDocId, documentNumber: 505, amount: "100.00" },
    ]);
    expect(restBody.payment.allocations).toHaveLength(1);
    expect(restBody.payment.remainingAfter).toBe("0.00");
    expect(restBody.receiptGenerated).toBe(false);
    expect(restBody.profile.summary).toMatchObject({
      outstanding: "0.00",
      paidTotal: "1300.00",
      openCreditReceiptCount: 0,
      paymentCount: 2,
      status: "cleared",
    });

    const storedAgain = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(body.payment.id))
    ).json();
    expect(JSON.stringify(storedAgain.receipt.snapshot)).toBe(firstSnapshot);
  });

  it("allocates by sale time even when receipt numbers are out of order", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const res = await postPaymentJson(
      oldestCustomerId,
      validPayment({
        amount: "100",
        method: "CASH",
        generateReceipt: false,
        idempotencyKey: "oldest-1",
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.payment.allocations).toEqual([
      { documentId: oldestEarlierDocId, documentNumber: 520, amount: "100.00" },
    ]);
    expect(body.payment.remainingAfter).toBe("600.00");
    // Only the receipt the payment actually touched is returned as updated.
    expect(body.updatedReceipts).toEqual([
      { documentId: oldestEarlierDocId, creditRemaining: "200.00", creditPaid: "100.00" },
    ]);
    const receipts = await (
      await getReceipts(new Request("http://localhost/api/test"), params(oldestCustomerId))
    ).json();
    expect(receipts.receipts).toMatchObject([
      { id: oldestLaterDocId, number: 510, creditRemaining: "400.00", creditPaid: "0.00" },
      { id: oldestEarlierDocId, number: 520, creditRemaining: "200.00", creditPaid: "100.00" },
    ]);
  });

  it("lets inactive customers pay down credit and reports their status", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const res = await postPaymentJson(
      inactiveCustomerId,
      validPayment({
        amount: "250",
        method: "CASH",
        generateReceipt: false,
        idempotencyKey: "inactive-1",
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.payment.remainingAfter).toBe("0.00");
    expect(body.profile.customer.isActive).toBe(false);
    expect(body.profile.summary).toMatchObject({
      outstanding: "0.00",
      paidTotal: "250.00",
      status: "cleared",
    });

    const fetched = await getProfile(
      new Request("http://localhost/api/test"),
      params(inactiveCustomerId)
    );
    expect(fetched.status).toBe(200);
    expect((await fetched.json()).summary.status).toBe("cleared");
  });

  it("keeps stored receipt snapshots immutable when the customer is edited and later payments are recorded", { timeout: 60000 }, async () => {
    mockSession = ownerSession();

    const renameFirst = await patchCustomer(
      new Request(`http://localhost/api/customers/${snapCustomerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Renamed Snapshot Buyer",
          address: "New Address",
          vatId: "300000000000399",
        }),
      }),
      params(snapCustomerId)
    );
    expect(renameFirst.status).toBe(200);

    const firstRes = await postPaymentJson(
      snapCustomerId,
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
    expect(first.payment.receipt.receiptNumber).toBe("CP-0004");

    const firstReceipt = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(first.payment.id))
    ).json();
    expect(firstReceipt.receipt.snapshot.customer).toEqual({
      id: snapCustomerId,
      name: "Renamed Snapshot Buyer",
      vatId: "300000000000399",
      crNumber: "CR-307",
      phone: "0501000007",
      address: "New Address",
    });
    expect(firstReceipt.receipt.snapshot.payment).toMatchObject({
      amount: "400.00",
      method: "BANK",
      note: "First",
    });
    expect(firstReceipt.receipt.snapshot.totals).toEqual({
      creditSales: "1000.00",
      totalReceived: "400.00",
      remainingAfter: "600.00",
    });
    const frozenSnapshot = JSON.stringify(firstReceipt.receipt.snapshot);

    const renameSecond = await patchCustomer(
      new Request(`http://localhost/api/customers/${snapCustomerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Final Snapshot Buyer", address: "Final Address" }),
      }),
      params(snapCustomerId)
    );
    expect(renameSecond.status).toBe(200);

    const secondRes = await postPaymentJson(
      snapCustomerId,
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
    expect(second.payment.receipt.receiptNumber).toBe("CP-0005");
    expect(second.profile.customer.name).toBe("Final Snapshot Buyer");
    expect(second.profile.customer.address).toBe("Final Address");
    expect(second.profile.summary).toMatchObject({
      outstanding: "500.00",
      paidTotal: "500.00",
      status: "open",
    });

    const secondReceipt = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(second.payment.id))
    ).json();
    expect(secondReceipt.receipt.snapshot.customer.name).toBe("Final Snapshot Buyer");
    expect(secondReceipt.receipt.snapshot.customer.address).toBe("Final Address");
    expect(secondReceipt.receipt.snapshot.totals).toEqual({
      creditSales: "1000.00",
      totalReceived: "500.00",
      remainingAfter: "500.00",
    });
    expect(secondReceipt.receipt.snapshot.allocations).toEqual([
      {
        documentId: expect.any(String),
        documentNumber: 530,
        amount: "100.00",
      },
    ]);

    // The first snapshot still shows the identity and totals at issue time.
    const firstAgain = await (
      await getStoredReceipt(new Request("http://localhost/api/test"), params(first.payment.id))
    ).json();
    expect(JSON.stringify(firstAgain.receipt.snapshot)).toBe(frozenSnapshot);

    const profile = await (
      await getProfile(new Request("http://localhost/api/test"), params(snapCustomerId))
    ).json();
    expect(profile.customer.name).toBe("Final Snapshot Buyer");
    expect(profile.customer.address).toBe("Final Address");
    expect(profile.timelineTotal).toBe(3);
    expect(profile.timeline[0]).toMatchObject({
      kind: "PAYMENT",
      note: "Second",
      receipt: { receiptNumber: "CP-0005" },
    });

    // Existing delete guard: the customer now has receipts, payments & receipts-on-file.
    const deleted = await deleteCustomer(
      new Request(`http://localhost/api/customers/${snapCustomerId}`, { method: "DELETE" }),
      params(snapCustomerId)
    );
    expect(deleted.status).toBe(409);
  });

  it("paginates credit payment history with running remaining balances", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const first = await getPayments(
      new Request(
        `http://localhost/api/customers/${pagePaymentsCustomerId}/credit-payments?page=1`
      ),
      params(pagePaymentsCustomerId)
    );
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.total).toBe(11);
    expect(firstBody.page).toBe(1);
    expect(firstBody.pageSize).toBe(10);
    expect(firstBody.payments).toHaveLength(10);
    // Newest payment (#11) leaves 3,900; oldest on page 1 (#2) leaves 4,800.
    expect(firstBody.payments[0]).toMatchObject({
      amount: "100.00",
      method: "CASH",
      remainingAfter: "3900.00",
      receipt: null,
      allocations: [],
      createdByEmail: userEmail,
    });
    expect(firstBody.payments[9].remainingAfter).toBe("4800.00");

    const second = await getPayments(
      new Request(
        `http://localhost/api/customers/${pagePaymentsCustomerId}/credit-payments?page=2`
      ),
      params(pagePaymentsCustomerId)
    );
    const secondBody = await second.json();
    expect(secondBody.page).toBe(2);
    expect(secondBody.payments).toHaveLength(1);
    expect(secondBody.payments[0].remainingAfter).toBe("4900.00");

    const invalid = await getPayments(
      new Request(
        `http://localhost/api/customers/${pagePaymentsCustomerId}/credit-payments?page=0`
      ),
      params(pagePaymentsCustomerId)
    );
    expect((await invalid.json()).page).toBe(1);
  });

  it("records a CREDIT receipt sold through POST /api/receipts and then settles it", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const saleRes = await createReceipt(
      new Request("http://localhost/api/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer: { name: "End To End Buyer", phone: "0501000010", vatId: "" },
          lines: [{ productId, quantity: "2" }],
          paymentMethod: "CREDIT",
          notes: "",
        }),
      })
    );
    expect(saleRes.status).toBe(201);
    const sale = await saleRes.json();
    expect(sale.customerId).toBe(e2eCustomerId);
    expect(sale.paymentMethod).toBe("CREDIT");
    const saleTotal = (Math.round(Number(sale.grandTotal) * 100) / 100).toFixed(2);
    expect(Number(saleTotal)).toBeGreaterThan(0);

    const product = await prisma.product.findUniqueOrThrow({
      where: { id: productId },
      select: { quantity: true },
    });
    expect(Number(product.quantity)).toBe(48);

    const profile = await (
      await getProfile(new Request("http://localhost/api/test"), params(e2eCustomerId))
    ).json();
    expect(profile.summary).toMatchObject({
      purchaseCount: 1,
      purchaseTotal: saleTotal,
      creditSalesTotal: saleTotal,
      creditReceiptCount: 1,
      openCreditReceiptCount: 1,
      outstanding: saleTotal,
      paidTotal: "0.00",
      status: "open",
    });

    const receipts = await (
      await getReceipts(new Request("http://localhost/api/test"), params(e2eCustomerId))
    ).json();
    expect(receipts.receipts).toHaveLength(1);
    expect(receipts.receipts[0]).toMatchObject({
      id: sale.id,
      number: sale.number,
      paymentMethod: "CREDIT",
      grandTotal: saleTotal,
      creditRemaining: saleTotal,
      creditPaid: "0.00",
    });

    const payRes = await postPaymentJson(
      e2eCustomerId,
      validPayment({
        amount: saleTotal,
        method: "CASH",
        generateReceipt: true,
        idempotencyKey: "e2e-1",
      })
    );
    expect(payRes.status).toBe(201);
    const payment = await payRes.json();
    expect(payment.receiptGenerated).toBe(true);
    expect(payment.payment.receipt.receiptNumber).toBe("CP-0006");
    expect(payment.payment.allocations).toEqual([
      { documentId: sale.id, documentNumber: sale.number, amount: saleTotal },
    ]);
    expect(payment.payment.remainingAfter).toBe("0.00");
    expect(payment.profile.summary).toMatchObject({
      outstanding: "0.00",
      paidTotal: saleTotal,
      openCreditReceiptCount: 0,
      status: "cleared",
    });
  });

  it("isolates profiles, receipts and stored payment receipts between tenants", { timeout: 60000 }, async () => {
    mockSession = ownerSession();
    const payments = await (
      await getPayments(new Request("http://localhost/api/test"), params(creditCustomerId))
    ).json();
    const paidPaymentId = payments.payments[0].id;

    mockSession = ownerSession(otherTenantId, otherUserId);
    const request = () => new Request("http://localhost/api/test");
    expect((await getProfile(request(), params(creditCustomerId))).status).toBe(404);
    expect((await getReceipts(request(), params(creditCustomerId))).status).toBe(404);
    expect((await getPayments(request(), params(creditCustomerId))).status).toBe(404);
    expect((await getStoredReceipt(request(), params(paidPaymentId))).status).toBe(404);

    const crossPay = await postPaymentJson(
      creditCustomerId,
      validPayment({ idempotencyKey: "other-tenant-pay" })
    );
    expect(crossPay.status).toBe(404);
    expect((await crossPay.json()).code).toBe("CUSTOMER_NOT_FOUND");

    // Tenant B's own customer is still readable and has no credit from tenant A.
    const own = await getProfile(request(), params(otherCustomerId));
    expect(own.status).toBe(200);
    const ownBody = await own.json();
    expect(ownBody.customer.id).toBe(otherCustomerId);
    expect(ownBody.summary.status).toBe("none");
    expect(ownBody.summary.outstanding).toBe("0.00");

    mockSession = ownerSession();
  });
});
