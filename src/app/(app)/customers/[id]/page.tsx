import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import {
  getCreditProfile,
  listCreditPayments,
  listCustomerReceipts,
} from "@/lib/customers/credit-profile";
import { CustomerCreditProfileClient } from "@/components/customers/customer-credit-profile-client";

export default async function CustomerCreditProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  const tenantId = session!.user.tenantId;

  const [profile, receipts, payments, settings] = await Promise.all([
    getCreditProfile(tenantId, id),
    listCustomerReceipts(tenantId, id, 1),
    listCreditPayments(tenantId, id, 1),
    withTenant(tenantId, (tx) => tx.settings.findUniqueOrThrow({ where: { tenantId } })),
  ]);

  if (!profile || !receipts || !payments) {
    notFound();
  }

  const canManageCatalog =
    session!.user.role === "OWNER" || settings.cashierCanManageCatalog;

  return (
    <CustomerCreditProfileClient
      initialProfile={profile}
      initialReceipts={receipts}
      initialPayments={payments}
      canManageCatalog={canManageCatalog}
    />
  );
}
