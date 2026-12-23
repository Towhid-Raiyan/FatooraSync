import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import {
  SupplierReceiptForm,
  type SupplierReceiptFormProduct,
  type SupplierReceiptInitial,
} from "@/components/suppliers/supplier-receipt-form";
import type { PurchasePaymentMethodValue } from "@/lib/suppliers/credit-types";

export default async function EditSupplierReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  const tenantId = session!.user.tenantId;

  const [suppliers, products, receipt] = await Promise.all([
    withTenant(tenantId, (tx) => tx.supplier.findMany({ orderBy: { name: "asc" } })),
    withTenant(tenantId, (tx) =>
      tx.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          nameEn: true,
          nameAr: true,
          sku: true,
          barcode: true,
          unit: true,
          unitPrice: true,
          vatRate: true,
          quantity: true,
          lowStockThreshold: true,
        },
        orderBy: { nameEn: "asc" },
      })
    ),
    withTenant(tenantId, (tx) =>
      tx.purchaseReceipt.findUnique({
        where: { id },
        include: {
          supplier: {
            select: { id: true, name: true, vatId: true, crNumber: true, phone: true, address: true },
          },
          lines: { orderBy: { id: "asc" } },
          _count: { select: { supplierCreditPaymentAllocations: true } },
        },
      })
    ),
  ]);

  if (!receipt) {
    notFound();
  }

  const serializedProducts: SupplierReceiptFormProduct[] = products.map((p) => ({
    id: p.id,
    nameEn: p.nameEn,
    nameAr: p.nameAr,
    sku: p.sku,
    barcode: p.barcode,
    unit: p.unit,
    unitPrice: p.unitPrice.toString(),
    vatRate: p.vatRate?.toString() ?? null,
    quantity: p.quantity.toString(),
    lowStockThreshold: p.lowStockThreshold?.toString() ?? null,
  }));

  const initialReceipt: SupplierReceiptInitial = {
    id: receipt.id,
    number: receipt.number,
    supplierReceiptNumber: receipt.supplierReceiptNumber,
    supplierId: receipt.supplierId,
    supplierName: receipt.supplier.name,
    supplierVatId: receipt.supplier.vatId,
    supplierCrNumber: receipt.supplier.crNumber,
    supplierPhone: receipt.supplier.phone,
    supplierAddress: receipt.supplier.address,
    purchaseDate: receipt.purchaseDate.toISOString(),
    createdAt: receipt.createdAt.toISOString(),
    updatedAt: receipt.updatedAt.toISOString(),
    paymentMethod: receipt.paymentMethod as PurchasePaymentMethodValue,
    notes: receipt.notes,
    hasCreditPayments: receipt._count.supplierCreditPaymentAllocations > 0,
    lines: receipt.lines.map((line) => ({
      productId: line.productId,
      productName: line.productName,
      unit: line.unit,
      quantity: line.quantity.toString(),
      unitPrice: line.unitPrice.toString(),
      vatAmount: line.lineVat.toString(),
    })),
  };

  return (
    <SupplierReceiptForm
      mode="edit"
      suppliers={suppliers}
      products={serializedProducts}
      initialReceipt={initialReceipt}
    />
  );
}
