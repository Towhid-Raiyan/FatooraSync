import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/config";
import { getDocumentPrintData } from "@/lib/receipts/get-print-data";
import { ReceiptPrintThermal } from "@/components/receipts/receipt-print-thermal";
import { ReceiptPrintA4 } from "@/components/receipts/receipt-print-a4";
import { CreditNotePrintToolbar } from "@/components/receipts/credit-note-print-toolbar";

export default async function CreditNotePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await auth();
  const tenantId = session!.user.tenantId;

  const data = await getDocumentPrintData(tenantId, id, "CREDIT_NOTE");
  if (!data) {
    notFound();
  }

  if (data.printFormat === "A4") {
    return (
      <>
        <CreditNotePrintToolbar />
        <ReceiptPrintA4
          tenant={data.tenant}
          document={data.document}
          qrImageDataUrl={data.qrImageDataUrl}
          showPrintButton={false}
        />
      </>
    );
  }
  return (
    <>
      <CreditNotePrintToolbar />
      <ReceiptPrintThermal
        tenant={data.tenant}
        document={data.document}
        qrImageDataUrl={data.qrImageDataUrl}
        showPrintButton={false}
      />
    </>
  );
}
