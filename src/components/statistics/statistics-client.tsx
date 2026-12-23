"use client";

import { useRef, useState } from "react";
import { Coins, Percent, TrendingUp } from "lucide-react";
import { SalesAnalyticsCard } from "@/components/statistics/sales-analytics-card";
import { CostingPanel } from "@/components/statistics/costing-panel";
import { VatPanel, type VatStats } from "@/components/statistics/vat-panel";
import { useLocale } from "@/lib/i18n/language-provider";
import { cn } from "@/lib/utils";
import type { SalesReport } from "@/lib/statistics/sales-types";
import type { CostingReport } from "@/lib/statistics/costing-types";

type StatisticsTab = "sales" | "costing" | "vat";

const TAB_ORDER: readonly StatisticsTab[] = ["sales", "costing", "vat"];

const TAB_ICONS: Record<StatisticsTab, React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>> = {
  sales: TrendingUp,
  costing: Coins,
  vat: Percent,
};

export function StatisticsClient({
  initial,
  initialSales,
  initialCosting,
}: {
  initial: VatStats;
  initialSales: SalesReport;
  initialCosting: CostingReport;
}) {
  const { dict } = useLocale();
  const [activeTab, setActiveTab] = useState<StatisticsTab>("sales");
  const tabRefs = useRef<Record<StatisticsTab, HTMLButtonElement | null>>({
    sales: null,
    costing: null,
    vat: null,
  });
  const statisticsDict = dict.statistics;

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const currentIndex = TAB_ORDER.indexOf(activeTab);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const nextTab = TAB_ORDER[(currentIndex + step + TAB_ORDER.length) % TAB_ORDER.length];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold text-heading">{statisticsDict.title}</h1>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
            {statisticsDict.ownerOnlyBadge}
          </span>
        </div>
        <p className="max-w-xl text-sm text-muted-fg">{statisticsDict.subtitle}</p>
      </div>

      <div
        role="tablist"
        aria-label={statisticsDict.tabsLabel}
        onKeyDown={handleTabKeyDown}
        className="inline-flex w-full items-center gap-0.5 self-start rounded-xl border border-border-subtle bg-[#F3F7F4] p-[3px] sm:w-auto"
      >
        {TAB_ORDER.map((tab) => {
          const active = activeTab === tab;
          const Icon = TAB_ICONS[tab];
          return (
            <button
              key={tab}
              ref={(node) => {
                tabRefs.current[tab] = node;
              }}
              type="button"
              role="tab"
              id={`statistics-tab-${tab}`}
              aria-selected={active}
              aria-controls={`statistics-panel-${tab}`}
              tabIndex={active ? 0 : -1}
              onClick={() => setActiveTab(tab)}
              className={cn(
                "inline-flex flex-1 cursor-pointer items-center justify-center gap-[7px] rounded-[9px] px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-all outline-none focus-visible:ring-3 focus-visible:ring-primary/20 sm:flex-initial",
                active
                  ? "bg-white text-primary shadow-[0_1px_2px_rgba(16,44,30,0.06),0_3px_10px_rgba(16,44,30,0.08)]"
                  : "text-[#5E7065] hover:text-heading"
              )}
            >
              <Icon className="size-[15px] shrink-0" aria-hidden="true" />
              {statisticsDict.tabs[tab]}
            </button>
          );
        })}
      </div>

      {/* Every panel stays mounted so each tab remembers its own period. */}
      <section
        id="statistics-panel-sales"
        role="tabpanel"
        aria-labelledby="statistics-tab-sales"
        hidden={activeTab !== "sales"}
      >
        <SalesAnalyticsCard initial={initialSales} active={activeTab === "sales"} />
      </section>

      <section
        id="statistics-panel-costing"
        role="tabpanel"
        aria-labelledby="statistics-tab-costing"
        hidden={activeTab !== "costing"}
      >
        <CostingPanel initial={initialCosting} />
      </section>

      <section
        id="statistics-panel-vat"
        role="tabpanel"
        aria-labelledby="statistics-tab-vat"
        hidden={activeTab !== "vat"}
      >
        <VatPanel initial={initial} />
      </section>
    </div>
  );
}
