import { PrintButton } from "@/components/receipts/print-button";

export interface LabelPrintItem {
  productId: string;
  productName: string;
  price: string;
  barcodeText: string;
  barcodeDataUrl: string;
  copies: number;
}

export function LabelPrintHtml({
  tenantTradeName,
  items,
  labelWidthMm,
  labelHeightMm,
  showPrintButton = true,
}: {
  tenantTradeName: string;
  items: LabelPrintItem[];
  labelWidthMm: number;
  labelHeightMm: number;
  showPrintButton?: boolean;
}) {
  const labels: LabelPrintItem[] = [];
  for (const item of items) {
    for (let i = 0; i < item.copies; i++) labels.push(item);
  }

  return (
    // One page per label. A die-cut roll feeds on the gap between labels, so
    // each page has to be exactly one label: one tall page makes the printer
    // run past the sticker, and an A4 page makes it print in the corner of a
    // sheet that isn't there. The two lengths must both be concrete --
    // `size: 50mm auto` is not valid CSS, browsers drop the declaration and
    // fall back to A4, which is what put a 50mm column in the middle of an A4
    // job and left the labels blank.
    <div
      id="print-target"
      className="mx-auto bg-white print:mx-0"
      style={{ width: `${labelWidthMm}mm` }}
      dir="ltr"
    >
      {labels.map((item, index) => (
        <div
          key={`${item.productId}-${index}`}
          className="flex flex-col items-center justify-center overflow-hidden border-b border-dashed border-gray-300 px-1 text-center text-black print:border-b-0"
          style={{
            width: `${labelWidthMm}mm`,
            height: `${labelHeightMm}mm`,
            breakInside: "avoid",
            breakAfter: index === labels.length - 1 ? "auto" : "page",
          }}
        >
          <div className="text-[8px] font-bold">{tenantTradeName}</div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, not an optimizable static asset */}
          <img
            src={item.barcodeDataUrl}
            alt=""
            className="mt-0.5"
            style={{ width: "80%", height: `${Math.max(labelHeightMm * 0.32, 6)}mm` }}
          />
          <div className="text-[6px] text-gray-600">{item.barcodeText}</div>
          <div className="mt-0.5 text-[7px] font-bold leading-tight">{item.productName}</div>
          <div className="mt-0.5 text-[9px] font-bold">SAR {item.price}</div>
          <div className="text-[5.5px] text-gray-500">(Incl. of all taxes)</div>
        </div>
      ))}

      {showPrintButton && <PrintButton />}

      <style>{`
        @media print {
          @page { size: ${labelWidthMm}mm ${labelHeightMm}mm; margin: 0; }
          #print-target { margin: 0 !important; }
        }
      `}</style>
    </div>
  );
}
