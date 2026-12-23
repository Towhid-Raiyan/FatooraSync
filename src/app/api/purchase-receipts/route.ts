import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth/config";
import { prisma } from "@/lib/db/client";
import { calculateDocumentTotals } from "@/lib/receipts/calculate-totals";
import { listSupplierReceiptsForTenant } from "@/lib/suppliers/receipts-list";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { assertCanManageCatalog } from "@/lib/rbac/require-catalog-access";
import { applyStockMovement } from "@/lib/inventory/apply-stock-movement";
import {
  PurchaseInputError,
  loadMovementWithRelations,
  parsePaymentMethod,
  parsePurchaseDate,
  parsePurchaseLines,
  parsePurchaseNotes,
  parseSupplierReceiptNumber,
  readSupplierInput,
  resolvePurchaseLines,
  resolveSupplierForReceipt,
} from "@/lib/purchasing/purchase-receipt-input";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.tenantId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const userId = session.user.id;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const catalogBlocked = await assertCanManageCatalog(tenantId, session.user.role);
  if (catalogBlocked) return catalogBlocked;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }
  const body = rawBody as Record<string, unknown>;

  try {
    const supplierInput = readSupplierInput(body);
    if (!supplierInput.supplierId && !supplierInput.name) {
      throw new PurchaseInputError("Supplier name is required", 400);
    }
    if (!supplierInput.supplierId && !supplierInput.mobile) {
      throw new PurchaseInputError("Supplier mobile is required", 400);
    }
    const paymentMethod = parsePaymentMethod(body.paymentMethod);
    const purchaseDate = parsePurchaseDate(body.purchaseDate);
    const supplierReceiptNumber = parseSupplierReceiptNumber(body.supplierReceiptNumber);
    const notes = parsePurchaseNotes(body.notes);
    const parsedLines = parsePurchaseLines(body.lines);

    const result = await prisma.$transaction(
      async (txn) => {
        const supplier = await resolveSupplierForReceipt(txn, tenantId, supplierInput);
        const resolvedLines = await resolvePurchaseLines(txn, tenantId, parsedLines);

        const { subtotal, vatTotal, grandTotal } = calculateDocumentTotals(resolvedLines);

        const tenantCounters = await txn.tenant.update({
          where: { id: tenantId },
          data: { nextPurchaseReceiptNumber: { increment: 1 } },
          select: { nextPurchaseReceiptNumber: true },
        });
        const number = tenantCounters.nextPurchaseReceiptNumber - 1;

        const created = await txn.purchaseReceipt.create({
          data: {
            tenantId,
            number,
            supplierReceiptNumber,
            supplierId: supplier.id,
            purchaseDate,
            paymentMethod,
            notes,
            subtotal,
            vatTotal,
            grandTotal,
            lines: {
              create: resolvedLines.map((line) => ({
                tenantId,
                productId: line.productId,
                productName: line.productName,
                unit: line.unit,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                vatRate: line.vatRate,
                lineSubtotal: line.lineSubtotal,
                lineVat: line.lineVat,
                lineTotal: line.lineTotal,
              })),
            },
          } as Prisma.PurchaseReceiptUncheckedCreateInput,
          include: { lines: true, supplier: true },
        });

        const movements = [];
        for (const line of resolvedLines) {
          const { movement } = await applyStockMovement(txn, {
            tenantId,
            productId: line.productId,
            type: "RESTOCK",
            quantityDelta: line.quantity,
            createdByUserId: userId,
            unitCost: line.unitPrice,
            supplierId: supplier.id,
            purchaseReceiptId: created.id,
          });
          movements.push(await loadMovementWithRelations(txn, movement.id));
        }

        return { purchaseReceipt: created, movements };
      },
      { timeout: 20000, maxWait: 5000 }
    );

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof PurchaseInputError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;

  const url = new URL(request.url);
  const result = await listSupplierReceiptsForTenant(tenantId, {
    page: url.searchParams.get("page"),
    search: url.searchParams.get("search"),
    dateFrom: url.searchParams.get("dateFrom"),
    dateTo: url.searchParams.get("dateTo"),
  });

  return NextResponse.json(result);
}
