import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/client";
import { withTenant } from "@/lib/db/tenant-context";
import { addDaysToDateKey, getRiyadhDateKey } from "@/lib/statistics/sales-period";
import { POST } from "./route";
import { DELETE, PATCH } from "./[id]/route";

let tenantId: string;
let otherTenantId: string;
let mockSession: { user: { id: string; tenantId: string; role: string } } | null = null;

vi.mock("@/lib/auth/config", () => ({
  auth: async () => mockSession,
}));

const todayKey = getRiyadhDateKey();

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function postRequest(body: unknown) {
  return jsonRequest("http://localhost/api/costing-entries", "POST", body);
}

function patchRequest(id: string, body: unknown) {
  return jsonRequest(`http://localhost/api/costing-entries/${id}`, "PATCH", body);
}

function deleteRequest(id: string) {
  return new Request(`http://localhost/api/costing-entries/${id}`, { method: "DELETE" });
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function createEntryFor(targetTenantId: string, amount = "50.00") {
  return withTenant(targetTenantId, (tx) =>
    tx.costEntry.create({
      data: {
        tenantId: targetTenantId,
        entryDate: new Date(`${todayKey}T00:00:00.000Z`),
        amount,
        category: "OTHER",
        note: "Test entry",
        paymentMethod: "CASH",
      } satisfies Prisma.CostEntryUncheckedCreateInput,
    })
  );
}

describe("/api/costing-entries", () => {
  beforeAll(async () => {
    const uniqueId = Date.now();
    const tenant = await prisma.tenant.create({
      data: {
        legalName: "Costing Entries Test Co",
        tradeNameEn: "Costing Entries Shop",
        vatNumber: `30000000003${uniqueId.toString().slice(-4)}`,
      },
    });
    tenantId = tenant.id;

    const otherTenant = await prisma.tenant.create({
      data: {
        legalName: "Costing Entries Other Co",
        tradeNameEn: "Costing Entries Other Shop",
        vatNumber: `30000000004${uniqueId.toString().slice(-4)}`,
      },
    });
    otherTenantId = otherTenant.id;

    mockSession = { user: { id: "", tenantId, role: "OWNER" } };
  });

  afterAll(async () => {
    await prisma.costEntry.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await prisma.$disconnect();
  });

  it("creates a cost entry and returns its DTO", async () => {
    const response = await POST(
      postRequest({
        amount: "145.5",
        date: todayKey,
        category: "rent",
        note: "  December rent  ",
        paymentMethod: "BANK",
      })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({
      date: todayKey,
      amount: "145.50",
      category: "rent",
      note: "December rent",
      paymentMethod: "BANK",
    });
    expect(typeof body.id).toBe("string");

    const row = await withTenant(tenantId, (tx) =>
      tx.costEntry.findUnique({ where: { id: body.id } })
    );
    expect(row?.tenantId).toBe(tenantId);
    expect(row?.category).toBe("RENT");

    await withTenant(tenantId, (tx) => tx.costEntry.delete({ where: { id: body.id } }));
  });

  it("validates create payloads and rejects bad input", async () => {
    const cases: unknown[] = [
      { amount: 0, date: todayKey, category: "rent" },
      { amount: -10, date: todayKey, category: "rent" },
      { amount: 1.234, date: todayKey, category: "rent" },
      { amount: 10, date: addDaysToDateKey(todayKey, 1), category: "rent" },
      { amount: 10, date: "not-a-date", category: "rent" },
      { amount: 10, date: todayKey, category: "tax" },
      { amount: 10, date: todayKey, category: "rent", paymentMethod: "CREDIT" },
      { amount: 10, date: todayKey, category: "rent", note: "x".repeat(501) },
    ];
    for (const body of cases) {
      const response = await POST(postRequest(body));
      expect(response.status, JSON.stringify(body)).toBe(400);
    }

    const malformed = await POST(
      new Request("http://localhost/api/costing-entries", { method: "POST", body: "{" })
    );
    expect(malformed.status).toBe(400);
  });

  it("updates an entry and validates patch payloads", async () => {
    const entry = await createEntryFor(tenantId);
    try {
      const response = await PATCH(
        patchRequest(entry.id, {
          amount: 99.99,
          category: "supplies",
          note: "Updated note",
          paymentMethod: "BANK",
          date: todayKey,
        }),
        idParams(entry.id)
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({
        id: entry.id,
        date: todayKey,
        amount: "99.99",
        category: "supplies",
        note: "Updated note",
        paymentMethod: "BANK",
      });

      const empty = await PATCH(patchRequest(entry.id, {}), idParams(entry.id));
      expect(empty.status).toBe(400);

      const missing = await PATCH(patchRequest("does-not-exist", { amount: 5 }), idParams("does-not-exist"));
      expect(missing.status).toBe(404);
    } finally {
      await withTenant(tenantId, (tx) => tx.costEntry.deleteMany({ where: { id: entry.id } }));
    }
  });

  it("deletes an entry only within the owning tenant", async () => {
    const otherEntry = await createEntryFor(otherTenantId);
    try {
      mockSession = { user: { id: "", tenantId, role: "OWNER" } };
      const crossPatch = await PATCH(
        patchRequest(otherEntry.id, { amount: 1 }),
        idParams(otherEntry.id)
      );
      expect(crossPatch.status).toBe(404);

      const crossDelete = await DELETE(deleteRequest(otherEntry.id), idParams(otherEntry.id));
      expect(crossDelete.status).toBe(404);

      const stillThere = await withTenant(otherTenantId, (tx) =>
        tx.costEntry.findUnique({ where: { id: otherEntry.id } })
      );
      expect(stillThere).not.toBeNull();
    } finally {
      await withTenant(otherTenantId, (tx) =>
        tx.costEntry.deleteMany({ where: { id: otherEntry.id } })
      );
    }
  });

  it("deletes an entry", async () => {
    const entry = await createEntryFor(tenantId);
    const response = await DELETE(deleteRequest(entry.id), idParams(entry.id));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, id: entry.id });

    const row = await withTenant(tenantId, (tx) =>
      tx.costEntry.findUnique({ where: { id: entry.id } })
    );
    expect(row).toBeNull();

    const again = await DELETE(deleteRequest(entry.id), idParams(entry.id));
    expect(again.status).toBe(404);
  });

  it("requires an owner session for create, update and delete", async () => {
    const entry = await createEntryFor(tenantId);
    try {
      mockSession = null;
      expect((await POST(postRequest({ amount: 10, date: todayKey, category: "rent" }))).status).toBe(401);
      expect((await PATCH(patchRequest(entry.id, { amount: 10 }), idParams(entry.id))).status).toBe(401);
      expect((await DELETE(deleteRequest(entry.id), idParams(entry.id))).status).toBe(401);

      mockSession = { user: { id: "", tenantId, role: "CASHIER" } };
      expect((await POST(postRequest({ amount: 10, date: todayKey, category: "rent" }))).status).toBe(403);
      expect((await PATCH(patchRequest(entry.id, { amount: 10 }), idParams(entry.id))).status).toBe(403);
      expect((await DELETE(deleteRequest(entry.id), idParams(entry.id))).status).toBe(403);
    } finally {
      mockSession = { user: { id: "", tenantId, role: "OWNER" } };
      await withTenant(tenantId, (tx) => tx.costEntry.deleteMany({ where: { id: entry.id } }));
    }
  });
});
