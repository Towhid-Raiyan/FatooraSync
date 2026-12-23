import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { withTenant } from "@/lib/db/tenant-context";
import { GET } from "./route";

let tenantId: string;
let otherTenantId: string;
let mockSession: { user: { tenantId: string; role: string } } | null = null;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

function getRequest(query = "") {
  return new Request(`http://localhost/api/statistics/sales${query}`);
}

async function seedDocument(
  targetTenantId: string,
  customerId: string,
  data: {
    type: "SALES_RECEIPT" | "QUOTATION" | "CREDIT_NOTE";
    number: number;
    paymentMethod?: "CASH" | "BANK" | "CREDIT" | null;
    grandTotal: number;
    createdAt: Date;
  }
) {
  const vatTotal = Math.round((data.grandTotal / 1.15) * 0.15 * 100) / 100;
  await withTenant(targetTenantId, (tx) =>
    tx.document.create({
      data: {
        type: data.type,
        number: data.number,
        customerId,
        subtotal: data.grandTotal - vatTotal,
        vatTotal,
        grandTotal: data.grandTotal,
        paymentMethod: data.paymentMethod ?? null,
        createdAt: data.createdAt,
      } as Prisma.DocumentUncheckedCreateInput,
    })
  );
}

describe("/api/statistics/sales", () => {
  beforeAll(async () => {
    const uniqueId = Date.now();
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Sales Statistics Test Co",
        tradeNameEn: "Sales Statistics Test Shop",
        vatNumber: `31000000000${uniqueId.toString().slice(-4)}`,
      },
    });
    tenantId = tenant.id;
    const otherTenant = await prisma.tenant.create({
      data: {
        legalName: "Other Sales Statistics Co",
        tradeNameEn: "Other Sales Statistics Shop",
        vatNumber: `32000000000${uniqueId.toString().slice(-4)}`,
      },
    });
    otherTenantId = otherTenant.id;
    mockSession = { user: { tenantId, role: "OWNER" } };

    const customer = await withTenant(tenantId, (tx) =>
      tx.customer.create({
        data: { name: "Walk-in", isWalkIn: true } as Prisma.CustomerUncheckedCreateInput,
      })
    );
    const otherCustomer = await withTenant(otherTenantId, (tx) =>
      tx.customer.create({
        data: { name: "Other Walk-in", isWalkIn: true } as Prisma.CustomerUncheckedCreateInput,
      })
    );

    // Riyadh day 2026-12-22 runs from 2026-12-21T21:00Z to 2026-12-22T21:00Z.
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 1,
      paymentMethod: "CASH",
      grandTotal: 115.5,
      createdAt: new Date("2026-12-21T21:00:00.000Z"), // exact start of Riyadh 22 Dec
    });
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 2,
      paymentMethod: "BANK",
      grandTotal: 230.25,
      createdAt: new Date("2026-12-22T20:59:59.999Z"), // last instant of Riyadh 22 Dec
    });
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 3,
      paymentMethod: "CREDIT",
      grandTotal: 50,
      createdAt: new Date("2026-12-22T12:00:00.000Z"),
    });
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 4,
      paymentMethod: null, // legacy receipt, no recorded payment method
      grandTotal: 20,
      createdAt: new Date("2026-12-22T09:00:00.000Z"),
    });

    // Adjacent Riyadh days: 21 Dec (week/month) and 23 Dec (week/month).
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 5,
      paymentMethod: "CASH",
      grandTotal: 10,
      createdAt: new Date("2026-12-21T20:59:59.999Z"), // last instant of Riyadh 21 Dec
    });
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 6,
      paymentMethod: "BANK",
      grandTotal: 75.25,
      createdAt: new Date("2026-12-22T21:00:00.000Z"), // exact start of Riyadh 23 Dec
    });

    // Same quarter, previous month.
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 7,
      paymentMethod: "CASH",
      grandTotal: 300,
      createdAt: new Date("2026-11-15T10:00:00.000Z"),
    });
    // Same quarter and year, first day of Q4 in Riyadh.
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 8,
      paymentMethod: "CREDIT",
      grandTotal: 400,
      createdAt: new Date("2026-09-30T21:30:00.000Z"), // 2026-10-01 00:30 Riyadh
    });
    // Previous quarter / previous year boundary: 2025-12-31T21:30Z is 2026-01-01
    // in Riyadh, so it belongs to year 2026; 20:30Z is still 31 Dec 2025.
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 9,
      paymentMethod: "CASH",
      grandTotal: 500,
      createdAt: new Date("2025-12-31T21:30:00.000Z"),
    });
    await seedDocument(tenantId, customer.id, {
      type: "SALES_RECEIPT",
      number: 10,
      paymentMethod: "CASH",
      grandTotal: 111,
      createdAt: new Date("2025-12-31T20:30:00.000Z"),
    });

    // Not sales: a quotation and a credit note on the target day.
    await seedDocument(tenantId, customer.id, {
      type: "QUOTATION",
      number: 1,
      paymentMethod: null,
      grandTotal: 999,
      createdAt: new Date("2026-12-22T10:00:00.000Z"),
    });
    await seedDocument(tenantId, customer.id, {
      type: "CREDIT_NOTE",
      number: 1,
      paymentMethod: null,
      grandTotal: 46,
      createdAt: new Date("2026-12-22T11:00:00.000Z"),
    });

    // Another tenant's sale on the target day must never leak in.
    await seedDocument(otherTenantId, otherCustomer.id, {
      type: "SALES_RECEIPT",
      number: 1,
      paymentMethod: "CASH",
      grandTotal: 777,
      createdAt: new Date("2026-12-22T10:00:00.000Z"),
    });
  });

  afterAll(async () => {
    await prisma.document.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await prisma.$disconnect();
  });

  it("returns the selected Riyadh day's payment breakdown only, including legacy unspecified receipts", async () => {
    const response = await GET(getRequest("?mode=day&date=2026-12-22"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();

    expect(body.mode).toBe("day");
    expect(body.anchorDate).toBe("2026-12-22");
    expect(body.startDate).toBe("2026-12-22");
    expect(body.endDate).toBe("2026-12-22");
    expect(body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.isLive).toBe(body.today === "2026-12-22");
    expect(body.totals.cash).toEqual({ amount: "115.50", receipts: 1 });
    expect(body.totals.bank).toEqual({ amount: "230.25", receipts: 1 });
    expect(body.totals.credit).toEqual({ amount: "50.00", receipts: 1 });
    expect(body.totals.unspecified).toEqual({ amount: "20.00", receipts: 1 });
    expect(body.totals.total).toEqual({ amount: "415.75", receipts: 4 });
  });

  it("uses Monday–Sunday weeks and keeps adjacent days on their own Riyadh dates", async () => {
    const weekResponse = await GET(getRequest("?mode=week&date=2026-12-22"));
    const week = await weekResponse.json();
    expect(week.startDate).toBe("2026-12-21");
    expect(week.endDate).toBe("2026-12-27");
    expect(week.totals.cash).toEqual({ amount: "125.50", receipts: 2 });
    expect(week.totals.bank).toEqual({ amount: "305.50", receipts: 2 });
    expect(week.totals.credit).toEqual({ amount: "50.00", receipts: 1 });
    expect(week.totals.unspecified).toEqual({ amount: "20.00", receipts: 1 });
    expect(week.totals.total).toEqual({ amount: "501.00", receipts: 6 });

    const previousDayResponse = await GET(getRequest("?mode=day&date=2026-12-21"));
    const previousDay = await previousDayResponse.json();
    expect(previousDay.totals.cash).toEqual({ amount: "10.00", receipts: 1 });
    expect(previousDay.totals.total).toEqual({ amount: "10.00", receipts: 1 });

    const nextDayResponse = await GET(getRequest("?mode=day&date=2026-12-23"));
    const nextDay = await nextDayResponse.json();
    expect(nextDay.totals.bank).toEqual({ amount: "75.25", receipts: 1 });
    expect(nextDay.totals.total).toEqual({ amount: "75.25", receipts: 1 });
  });

  it("aggregates month, quarter and year using Riyadh calendar boundaries", async () => {
    const month = await (await GET(getRequest("?mode=month&date=2026-12-22"))).json();
    expect(month.startDate).toBe("2026-12-01");
    expect(month.endDate).toBe("2026-12-31");
    expect(month.totals.total).toEqual({ amount: "501.00", receipts: 6 });

    const quarter = await (await GET(getRequest("?mode=quarter&date=2026-12-22"))).json();
    expect(quarter.startDate).toBe("2026-10-01");
    expect(quarter.endDate).toBe("2026-12-31");
    expect(quarter.totals.cash).toEqual({ amount: "425.50", receipts: 3 });
    expect(quarter.totals.bank).toEqual({ amount: "305.50", receipts: 2 });
    expect(quarter.totals.credit).toEqual({ amount: "450.00", receipts: 2 });
    expect(quarter.totals.unspecified).toEqual({ amount: "20.00", receipts: 1 });
    expect(quarter.totals.total).toEqual({ amount: "1201.00", receipts: 8 });

    const year = await (await GET(getRequest("?mode=year&date=2026-12-22"))).json();
    expect(year.startDate).toBe("2026-01-01");
    expect(year.endDate).toBe("2026-12-31");
    expect(year.totals.cash).toEqual({ amount: "925.50", receipts: 4 });
    expect(year.totals.bank).toEqual({ amount: "305.50", receipts: 2 });
    expect(year.totals.credit).toEqual({ amount: "450.00", receipts: 2 });
    expect(year.totals.unspecified).toEqual({ amount: "20.00", receipts: 1 });
    expect(year.totals.total).toEqual({ amount: "1701.00", receipts: 9 });

    const previousYear = await (await GET(getRequest("?mode=year&date=2025-12-31"))).json();
    expect(previousYear.startDate).toBe("2025-01-01");
    expect(previousYear.endDate).toBe("2025-12-31");
    expect(previousYear.totals.cash).toEqual({ amount: "111.00", receipts: 1 });
    expect(previousYear.totals.total).toEqual({ amount: "111.00", receipts: 1 });
  });

  it("returns zeros for a period with no sales", async () => {
    const body = await (await GET(getRequest("?mode=day&date=2019-03-01"))).json();
    for (const key of ["cash", "bank", "credit", "unspecified", "total"] as const) {
      expect(body.totals[key]).toEqual({ amount: "0.00", receipts: 0 });
    }
  });

  it("defaults to today's live daily report when mode/date are omitted", async () => {
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("day");
    expect(body.anchorDate).toBe(body.today);
    expect(body.startDate).toBe(body.today);
    expect(body.endDate).toBe(body.today);
    expect(body.isLive).toBe(true);
  });

  it("rejects invalid mode or date values", async () => {
    for (const query of [
      "?mode=daily",
      "?mode=day&date=2026-02-30",
      "?mode=day&date=2026-12-22T00:00:00Z",
      "?mode=day&date=1999-12-31",
      "?mode=week&date=not-a-date",
    ]) {
      const response = await GET(getRequest(query));
      expect(response.status, query).toBe(400);
    }
  });

  it("returns 403 for a Cashier (owner-only)", async () => {
    mockSession = { user: { tenantId, role: "CASHIER" } };
    try {
      const response = await GET(getRequest("?mode=day&date=2026-12-22"));
      expect(response.status).toBe(403);
    } finally {
      mockSession = { user: { tenantId, role: "OWNER" } };
    }
  });

  it("returns 401 when unauthenticated", async () => {
    mockSession = null;
    try {
      const response = await GET(getRequest());
      expect(response.status).toBe(401);
    } finally {
      mockSession = { user: { tenantId, role: "OWNER" } };
    }
  });
});
