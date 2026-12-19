import { auth } from "@/lib/auth/config";
import { listCreditNotes } from "@/lib/receipts/returns";
import { ReturnsClient } from "@/components/returns/returns-client";

export default async function ReturnsPage() {
  const session = await auth();
  const tenantId = session!.user.tenantId;
  const initial = await listCreditNotes(tenantId, { page: 1 });
  return <ReturnsClient initial={initial} />;
}
