import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { prisma } from "@/lib/db/client";
import { withTenant } from "@/lib/db/tenant-context";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { assertCanManageCatalog } from "@/lib/rbac/require-catalog-access";
import { round3, calculateDocumentTotals } from "@/lib/receipts/calculate-totals";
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
  type ResolvedPurchaseLine,
} from "@/lib/purchasing/purchase-receipt-input";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const { id } = await params;

  const purchaseReceipt = await withTenant(tenantId, (txn) =>
    txn.purchaseReceipt.findUnique({
      where: { id },
      include: {
        supplier: {
          select: { id: true, name: true, vatId: true, crNumber: true, phone: true, address: true },
        },
        lines: { orderBy: { id: "asc" } },
        _count: { select: { supplierCreditPaymentAllocations: true } },
      },
    })
  );
  if (!purchaseReceipt) {
    return NextResponse.json({ error: "Purchase receipt not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: purchaseReceipt.id,
    number: purchaseReceipt.number,
    supplierReceiptNumber: purchaseReceipt.supplierReceiptNumber,
    supplierId: purchaseReceipt.supplierId,
    purchaseDate: purchaseReceipt.purchaseDate.toISOString(),
    createdAt: purchaseReceipt.createdAt.toISOString(),
    updatedAt: purchaseReceipt.updatedAt.toISOString(),
    paymentMethod: purchaseReceipt.paymentMethod,
    notes: purchaseReceipt.notes,
    subtotal: purchaseReceipt.subtotal.toString(),
    vatTotal: purchaseReceipt.vatTotal.toString(),
    grandTotal: purchaseReceipt.grandTotal.toString(),
    hasCreditPayments: purchaseReceipt._count.supplierCreditPaymentAllocations > 0,
    supplier: purchaseReceipt.supplier,
    lines: purchaseReceipt.lines.map((line) => ({
      id: line.id,
      productId: line.productId,
      productName: line.productName,
      unit: line.unit,
      quantity: line.quantity.toString(),
      unitPrice: line.unitPrice.toString(),
      vatRate: line.vatRate.toString(),
      lineSubtotal: line.lineSubtotal.toString(),
      lineVat: line.lineVat.toString(),
      lineTotal: line.lineTotal.toString(),
    })),
  });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
  const { id } = await params;

  try {
    const result = await prisma.$transaction(
      async (txn) => {
        // Lock the same Tenant row purchase-receipt saves and supplier credit
        // payments touch, so a concurrent payment cannot allocate against a
        // stale balance while this receipt's total/payment method is changing.
        await txn.tenant.update({
          where: { id: tenantId },
          data: { nextPurchaseReceiptNumber: { increment: 0 } },
          select: { id: true },
        });

        const existing = await txn.purchaseReceipt.findFirst({
          where: { id, tenantId },
          include: {
            lines: true,
            supplier: true,
            supplierCreditPaymentAllocations: { select: { id: true } },
          },
        });
        if (!existing) {
          throw new PurchaseInputError("Purchase receipt not found", 404);
        }
        if (existing.supplierCreditPaymentAllocations.length > 0) {
          throw new PurchaseInputError(
            "This supplier receipt has supplier credit payments recorded and cannot be edited",
            409
          );
        }

        let supplierId = existing.supplierId;
        const supplierInput = readSupplierInput(body);
        const hasSupplierIdKey = Object.prototype.hasOwnProperty.call(body, "supplierId");
        if (hasSupplierIdKey || supplierInput.hasDetails) {
          if (!hasSupplierIdKey) {
            // Caller edited supplier details without sending an id: keep the
            // receipt's current supplier unless a real id/empty id is present.
            supplierInput.supplierId = existing.supplierId;
          }
          const supplier = await resolveSupplierForReceipt(txn, tenantId, supplierInput);
          supplierId = supplier.id;
        }

        const paymentMethod =
          body.paymentMethod !== undefined
            ? parsePaymentMethod(body.paymentMethod)
            : existing.paymentMethod;
        const purchaseDate =
          body.purchaseDate !== undefined
            ? parsePurchaseDate(body.purchaseDate)
            : existing.purchaseDate;
        const supplierReceiptNumber = Object.prototype.hasOwnProperty.call(body, "supplierReceiptNumber")
          ? parseSupplierReceiptNumber(body.supplierReceiptNumber)
          : existing.supplierReceiptNumber;
        const notes = Object.prototype.hasOwnProperty.call(body, "notes")
          ? parsePurchaseNotes(body.notes)
          : existing.notes;

        const linesTouched = body.lines !== undefined;
        let resolvedLines: ResolvedPurchaseLine[];
        if (linesTouched) {
          const parsedLines = parsePurchaseLines(body.lines);
          resolvedLines = await resolvePurchaseLines(txn, tenantId, parsedLines);
        } else {
          resolvedLines = existing.lines.map((line) => ({
            productId: line.productId,
            productName: line.productName,
            unit: line.unit,
            quantity: Number(line.quantity),
            unitPrice: Number(line.unitPrice),
            vatAmount: Number(line.lineVat),
            vatRate: Number(line.vatRate),
            lineSubtotal: Number(line.lineSubtotal),
            lineVat: Number(line.lineVat),
            lineTotal: Number(line.lineTotal),
          }));
        }

        const totals = linesTouched
          ? calculateDocumentTotals(resolvedLines)
          : {
              subtotal: Number(existing.subtotal),
              vatTotal: Number(existing.vatTotal),
              grandTotal: Number(existing.grandTotal),
            };

        const updated = await txn.purchaseReceipt.update({
          where: { id: existing.id },
          data: {
            supplierId,
            supplierReceiptNumber,
            purchaseDate,
            paymentMethod,
            notes,
            subtotal: totals.subtotal,
            vatTotal: totals.vatTotal,
            grandTotal: totals.grandTotal,
            ...(linesTouched
              ? {
                  lines: {
                    deleteMany: {},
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
                }
              : {}),
          },
          include: { lines: { orderBy: { id: "asc" } }, supplier: true },
        });

        const movements = [];
        if (linesTouched) {
          // Stock is adjusted by per-product quantity deltas rather than
          // reversing the original RESTOCK ledger entries: the movement
          // ledger is append-only, so an edit that adds units writes another
          // RESTOCK while removed units write a negative ADJUSTMENT.
          const oldQty = new Map<string, number>();
          const oldPrice = new Map<string, number>();
          for (const line of existing.lines) {
            oldQty.set(line.productId, (oldQty.get(line.productId) ?? 0) + Number(line.quantity));
            oldPrice.set(line.productId, Number(line.unitPrice));
          }
          const newQty = new Map<string, number>();
          const newPrice = new Map<string, number>();
          for (const line of resolvedLines) {
            newQty.set(line.productId, (newQty.get(line.productId) ?? 0) + line.quantity);
            newPrice.set(line.productId, line.unitPrice);
          }
          const productIds = new Set<string>([...oldQty.keys(), ...newQty.keys()]);
          for (const productId of productIds) {
            const delta = round3((newQty.get(productId) ?? 0) - (oldQty.get(productId) ?? 0));
            if (Math.abs(delta) < 0.0005) continue;
            const unitCost = newPrice.get(productId) ?? oldPrice.get(productId) ?? null;
            const { movement } = await applyStockMovement(txn, {
              tenantId,
              productId,
              type: delta > 0 ? "RESTOCK" : "ADJUSTMENT",
              quantityDelta: delta,
              createdByUserId: userId,
              reason: delta > 0 ? undefined : "OTHER",
              note: delta > 0 ? null : `Purchase receipt #${existing.number} edited`,
              unitCost,
              supplierId,
              purchaseReceiptId: existing.id,
            });
            movements.push(await loadMovementWithRelations(txn, movement.id));
          }
        }

        return { purchaseReceipt: updated, movements };
      },
      { timeout: 20000, maxWait: 5000 }
    );

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof PurchaseInputError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
