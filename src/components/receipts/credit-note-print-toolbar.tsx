"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n/language-provider";

export function CreditNotePrintToolbar() {
  const { dict, locale } = useLocale();
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  return (
    <div className="sticky top-0 z-20 mx-auto mb-3 flex w-fit max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border border-border-subtle bg-bg-card/95 p-1.5 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)] backdrop-blur-sm print:hidden">
      <Button variant="outline" size="sm" asChild>
        <Link href="/receipts">
          <BackIcon className="size-4" aria-hidden />
          {dict.returns.backToReceiptHistory}
        </Link>
      </Button>
      <Button type="button" variant="primary" size="sm" onClick={() => window.print()}>
        <Printer className="size-4" aria-hidden />
        {dict.printChrome.print}
      </Button>
    </div>
  );
}
