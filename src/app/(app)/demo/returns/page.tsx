import { auth } from "@/lib/auth/config";
import { prisma } from "@/lib/db/client";
import { ReturnsDemo } from "@/components/returns/returns-demo";

// Unlinked preview route for the returns/refunds UX. Reads only the tenant name
// and VAT number to render the mock credit note header -- never touches
// documents, stock, or refunds.
export default async function ReturnsDemoPage() {
  const session = await auth();
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: session!.user.tenantId },
    select: { legalName: true, tradeNameEn: true, tradeNameAr: true, vatNumber: true },
  });

  return <ReturnsDemo tenant={tenant} />;
}
