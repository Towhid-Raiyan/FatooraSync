import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { withTenant } from "@/lib/db/tenant-context";
import { addDaysToDateKey, getRiyadhDateKey } from "@/lib/statistics/sales-period";
import { GET } from "./route";

let tenantId: string;
let otherTenantId: string;
let mockSession: { user: { id: string; tenantId: string; role: string } } | null = null;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

function getRequest(query = "") {
  return new Request(`http://localhost/api/statistics/costing${query}`);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function utcDate(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

const todayKey = getRiyadhDateKey();
const [todayYear, todayMonth, todayDay] = todayKey.split("-").map(Number);
const monthOtherKey = `${todayKey.slice(0, 7)}-${todayDay === 1 ? "02" : "01"}`;
// A date in a different month but the same year, so month and year views differ.
const otherMonth = todayMonth === 1 ? 12 : 1;
const otherMonthKey = `${todayYear}-${pad2(otherMonth)}-15`;

describe("/api/statistics/costing", () => {
  beforeAll(async () => {
    const uniqueId = Date.now();
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Costing Stats Test Co",
        tradeNameEn: "Costing Stats Shop",
        vatNumber: `30000000001${uniqueId.toString().slice(-4)}`,
      },
    });
    tenantId = tenant.id;

    const otherTenant = await prisma.tenant.create({
      data: {
        legalName: "Costing Stats Other Co",
        tradeNameEn: "Costing Stats Other Shop",
        vatNumber: `30000000002${uniqueId.toString().slice(-4)}`,
      },
    });
    otherTenantId = otherTenant.id;

    mockSession = { user: { id: "", tenantId, role: "OWNER" } };

    await withTenant(tenantId, (tx) =>
      tx.costEntry.createMany({
        data: [
          {
            entryDate: utcDate(todayKey),
            amount: "120.50",
            category: "RENT",
            note: "Delivery fuel",
            paymentMethod: "CASH",
          },
          {
            entryDate: utcDate(monthOtherKey),
            amount: "80.00",
            category: "UTILITIES",
            note: null,
            paymentMethod: "BANK",
          },
          {
            entryDate: utcDate(otherMonthKey),
            amount: "200.00",
            category: "SALARIES",
            note: "Staff salaries",
            paymentMethod: "BANK",
          },
        ] as Prisma.CostEntryUncheckedCreateInput[],
      })
    );

    await withTenant(otherTenantId, (tx) =>
      tx.costEntry.create({
        data: {
          entryDate: utcDate(todayKey),
          amount: "999.99",
          category: "OTHER",
          note: "Other tenant cost",
          paymentMethod: "CASH",
        },
      } as Prisma.CostEntryUncheckedCreateInput)
    );
  });

  afterAll(async () => {
    await prisma.costEntry.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await prisma.$disconnect();
  });

  it("returns month entries and today/month/year KPIs for the tenant only", async () => {
    const response = await GET(getRequest(`?mode=month&date=${todayKey}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const body = await response.json();
    expect(body.mode).toBe("month");
    expect(body.startDate).toBe(`${todayKey.slice(0, 7)}-01`);
    expect(body.entries).toHaveLength(2);
    expect(body.entries.map((entry: { date: string }) => entry.date)).toEqual(
      [monthOtherKey, todayKey].sort()
    );
    expect(body.entries[0].amount).toBe("80.00");
    expect(body.entries[1]).toMatchObject({
      amount: "120.50",
      category: "rent",
      note: "Delivery fuel",
      paymentMethod: "CASH",
    });

    expect(body.kpis.today).toEqual({ amount: "120.50", count: 1 });
    expect(body.kpis.month).toEqual({ amount: "200.50", count: 2 });
    expect(body.kpis.year).toEqual({ amount: "400.50", count: 3 });
  });

  it("filters entries by day and by year while keeping KPIs anchored to today", async () => {
    const dayResponse = await GET(getRequest(`?mode=day&date=${todayKey}`));
    expect(dayResponse.status).toBe(200);
    const dayBody = await dayResponse.json();
    expect(dayBody.entries).toHaveLength(1);
    expect(dayBody.entries[0].amount).toBe("120.50");
    expect(dayBody.kpis.month.amount).toBe("200.50");

    const yearResponse = await GET(getRequest(`?mode=year&date=${todayKey}`));
    const yearBody = await yearResponse.json();
    expect(yearBody.entries).toHaveLength(3);
    expect(yearBody.kpis.year).toEqual({ amount: "400.50", count: 3 });

    const otherMonthResponse = await GET(getRequest(`?mode=month&date=${otherMonthKey}`));
    const otherMonthBody = await otherMonthResponse.json();
    expect(otherMonthBody.entries).toHaveLength(1);
    expect(otherMonthBody.entries[0].amount).toBe("200.00");

    const emptyResponse = await GET(getRequest("?mode=day&date=2019-05-05"));
    const emptyBody = await emptyResponse.json();
    expect(emptyBody.entries).toEqual([]);
    // KPIs are always relative to today, even while browsing an empty period.
    expect(emptyBody.kpis.today).toEqual({ amount: "120.50", count: 1 });
  });

  it("scopes results to the signed-in tenant", async () => {
    mockSession = { user: { id: "", tenantId: otherTenantId, role: "OWNER" } };
    try {
      const response = await GET(getRequest(`?mode=month&date=${todayKey}`));
      const body = await response.json();
      expect(body.entries).toHaveLength(1);
      expect(body.entries[0].amount).toBe("999.99");
      expect(body.kpis.year).toEqual({ amount: "999.99", count: 1 });
    } finally {
      mockSession = { user: { id: "", tenantId, role: "OWNER" } };
    }
  });

  it("defaults to month mode anchored today", async () => {
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("month");
    expect(body.anchorDate).toBe(todayKey);
    expect(body.today).toBe(todayKey);
    expect(body.isLive).toBe(true);
  });

  it("rejects invalid mode and date query params", async () => {
    const badMode = await GET(getRequest("?mode=week"));
    expect(badMode.status).toBe(400);

    const badDate = await GET(getRequest("?mode=day&date=2026-02-31"));
    expect(badDate.status).toBe(400);

    const futureOk = await GET(getRequest(`?mode=day&date=${addDaysToDateKey(todayKey, 1)}`));
    expect(futureOk.status).toBe(200);
  });

  it("requires an owner session", async () => {
    mockSession = null;
    const unauth = await GET(getRequest());
    expect(unauth.status).toBe(401);

    mockSession = { user: { id: "", tenantId, role: "CASHIER" } };
    try {
      const forbidden = await GET(getRequest());
      expect(forbidden.status).toBe(403);
    } finally {
      mockSession = { user: { id: "", tenantId, role: "OWNER" } };
    }
  });
});
