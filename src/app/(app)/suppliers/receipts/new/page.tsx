import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import { SupplierReceiptForm, type SupplierReceiptFormProduct } from "@/components/suppliers/supplier-receipt-form";

export default async function NewSupplierReceiptPage({
  searchParams,
}: {
  searchParams: Promise<{ supplierId?: string | string[] }>;
}) {
  const session = await auth();
  const tenantId = session!.user.tenantId;
  const { supplierId } = await searchParams;

  const [suppliers, products] = await Promise.all([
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
  ]);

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

  const presetSupplier =
    typeof supplierId === "string" ? suppliers.find((supplier) => supplier.id === supplierId) ?? null : null;

  return (
    <SupplierReceiptForm
      mode="create"
      suppliers={suppliers}
      products={serializedProducts}
      presetSupplier={presetSupplier}
    />
  );
}
