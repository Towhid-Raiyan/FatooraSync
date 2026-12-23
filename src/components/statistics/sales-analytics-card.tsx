"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { useLocale } from "@/lib/i18n/language-provider";
import { cn } from "@/lib/utils";
import {
  SALES_MIN_DATE_KEY,
  canGoSalesPeriod,
  getSalesPeriod,
  isSupportedSalesDateKey,
  salesDateKeyToUtcDate,
  shiftSalesAnchor,
} from "@/lib/statistics/sales-period";
import {
  SALES_MODES,
  SALES_PAYMENT_METHOD_KEYS,
  type SalesBreakdownKey,
  type SalesMode,
  type SalesReport,
  type SalesTotals,
} from "@/lib/statistics/sales-types";

const LIVE_REFRESH_MS = 15_000;

const RENDER_ORDER: readonly SalesBreakdownKey[] = [...SALES_PAYMENT_METHOD_KEYS, "unspecified"];

const METHOD_COLOR: Record<SalesBreakdownKey, string> = {
  cash: "#0E8A53",
  bank: "#3579C6",
  credit: "#D89A2B",
  unspecified: "#9AA8A0",
};

const PERCENT_BADGE: Record<SalesBreakdownKey, string> = {
  cash: "border-[#BDE5CC] bg-[#EAF7EF] text-[#0B6B3A]",
  bank: "border-[#B9D9F7] bg-[#EAF4FF] text-[#0B5C9E]",
  credit: "border-[#F2D99A] bg-[#FFF7E6] text-[#946200]",
  unspecified: "border-border-subtle bg-[#F3F7F4] text-[#5B6B61]",
};

const DONUT_RADIUS = 72;
const DONUT_STROKE = 28;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

const CARD_CLASS =
  "gap-0 overflow-hidden border border-border-subtle py-0 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]";

interface DonutSegment {
  key: SalesBreakdownKey;
  dash: number;
  rest: number;
  offset: number;
}

function buildDonutSegments(totals: SalesTotals): DonutSegment[] {
  const total = Number(totals.total.amount) || 0;
  if (total <= 0) return [];
  const segments: DonutSegment[] = [];
  let offset = 0;
  for (const key of RENDER_ORDER) {
    const amount = Number(totals[key].amount) || 0;
    if (amount <= 0) continue;
    const fraction = amount / total;
    const length = DONUT_CIRCUMFERENCE * fraction;
    const gap = fraction > 0.035 ? 4 : 0;
    const dash = Math.max(length - gap, 0.5);
    segments.push({ key, dash, rest: DONUT_CIRCUMFERENCE - dash, offset });
    offset += length;
  }
  return segments;
}

function formatPeriodHeading(
  report: SalesReport,
  dateLocale: string,
  quarterLabel: (quarter: number, year: number) => string
): string {
  const start = salesDateKeyToUtcDate(report.startDate);
  const end = salesDateKeyToUtcDate(report.endDate);
  if (report.mode === "day") {
    return new Intl.DateTimeFormat(dateLocale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(start);
  }
  if (report.mode === "week") {
    return new Intl.DateTimeFormat(dateLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).formatRange(start, end);
  }
  if (report.mode === "month") {
    return new Intl.DateTimeFormat(dateLocale, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(start);
  }
  if (report.mode === "quarter") {
    return quarterLabel(Math.floor(start.getUTCMonth() / 3) + 1, start.getUTCFullYear());
  }
  return new Intl.DateTimeFormat(dateLocale, { year: "numeric", timeZone: "UTC" }).format(start);
}

export function SalesAnalyticsCard({
  initial,
  active = true,
}: {
  initial: SalesReport;
  // Pause the live refresh while the Sales tab is hidden; the component stays
  // mounted so its selected period is remembered when switching back.
  active?: boolean;
}) {
  const { dict, locale } = useLocale();
  const dateLocale = locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB";
  const moneyFormat = new Intl.NumberFormat(dateLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const money = (value: number) => moneyFormat.format(value || 0);
  const salesDict = dict.statistics.sales;

  const [mode, setMode] = useState<SalesMode>("day");
  const [anchor, setAnchor] = useState(initial.anchorDate);
  const [report, setReport] = useState<SalesReport>(initial);
  const [todayKey, setTodayKey] = useState(initial.today);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [hoverMethod, setHoverMethod] = useState<SalesBreakdownKey | null>(null);
  const [pinnedMethod, setPinnedMethod] = useState<SalesBreakdownKey | null>(null);

  const skipInitialFetch = useRef(true);
  const requestSeq = useRef(0);
  const loadingRef = useRef(false);

  const loadSales = useCallback(
    async (nextMode: SalesMode, nextAnchor: string, options?: { silent?: boolean }) => {
      const silent = options?.silent === true;
      // A live refresh must never overtake an explicit period change that is
      // still loading, otherwise the loading state could clear on stale data.
      if (silent && loadingRef.current) return;
      const seq = ++requestSeq.current;
      if (!silent) {
        loadingRef.current = true;
        setLoading(true);
      }
      try {
        const params = new URLSearchParams({ mode: nextMode, date: nextAnchor });
        const response = await fetch(`/api/statistics/sales?${params.toString()}`, { cache: "no-store" });
        if (!response.ok) throw new Error("failed");
        const body = (await response.json()) as SalesReport;
        if (seq !== requestSeq.current) return;
        setReport(body);
        setTodayKey(body.today);
        setError(false);
      } catch {
        if (seq !== requestSeq.current) return;
        if (!silent) setError(true);
      } finally {
        if (seq === requestSeq.current) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    []
  );

  // The server already supplied today's report, so skip the redundant fetch on
  // mount and fetch whenever the user changes the period type or date.
  useEffect(() => {
    if (skipInitialFetch.current) {
      skipInitialFetch.current = false;
      return;
    }
    void loadSales(mode, anchor);
  }, [mode, anchor, loadSales]);

  const periodIncludesToday = getSalesPeriod(mode, anchor, todayKey).includesToday;

  // Live "today" updates: refresh the selected period quietly while it includes
  // today and the tab is visible, plus immediately on focus/visibility return.
  useEffect(() => {
    if (!periodIncludesToday || !active) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void loadSales(mode, anchor, { silent: true });
    };
    const interval = window.setInterval(refresh, LIVE_REFRESH_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [mode, anchor, periodIncludesToday, active, loadSales]);

  const totals = report.totals;
  const totalAmount = Number(totals.total.amount) || 0;
  const periodHeading = formatPeriodHeading(report, dateLocale, dict.statistics.quarterLabel);
  const focusedMethod = totalAmount > 0 ? (hoverMethod ?? pinnedMethod) : null;
  const focusedAmount = focusedMethod ? Number(totals[focusedMethod].amount) || 0 : totalAmount;
  const focusedShare = focusedMethod && totalAmount > 0 ? (focusedAmount / totalAmount) * 100 : 0;
  const centerLabel = focusedMethod ? salesDict.methods[focusedMethod] : salesDict.totalSales;
  const centerAmountText = money(focusedAmount);
  const centerFontSize = centerAmountText.length >= 12 ? 18 : centerAmountText.length >= 10 ? 21 : 27;
  const centerKey = `${focusedMethod ?? "total"}:${focusedMethod ? totals[focusedMethod].amount : totals.total.amount}`;
  const segments = buildDonutSegments(totals);
  const visibleMethods = RENDER_ORDER.filter(
    (key) => key !== "unspecified" || totals.unspecified.receipts > 0 || Number(totals.unspecified.amount) > 0
  );
  const receiptsSub =
    totals.total.receipts === 0
      ? salesDict.noReceipts
      : report.isLive
        ? salesDict.receiptsSoFar(totals.total.receipts)
        : salesDict.receiptsCount(totals.total.receipts);
  const prevDisabled = !canGoSalesPeriod(mode, anchor, -1, todayKey);
  const nextDisabled = !canGoSalesPeriod(mode, anchor, 1, todayKey);
  const todayDisabled = anchor === todayKey;

  function clearSpotlight() {
    setHoverMethod(null);
    setPinnedMethod(null);
  }

  function handleModeChange(nextMode: SalesMode) {
    if (nextMode === mode) return;
    clearSpotlight();
    setError(false);
    setMode(nextMode);
  }

  function handleShift(direction: -1 | 1) {
    if (!canGoSalesPeriod(mode, anchor, direction, todayKey)) return;
    clearSpotlight();
    setError(false);
    setAnchor(shiftSalesAnchor(mode, anchor, direction, todayKey));
  }

  function handleToday() {
    if (anchor === todayKey) return;
    clearSpotlight();
    setError(false);
    setAnchor(todayKey);
  }

  function handleDateChange(nextValue: string) {
    if (!isSupportedSalesDateKey(nextValue)) return;
    const nextAnchor = nextValue > todayKey ? todayKey : nextValue;
    if (nextAnchor === anchor) return;
    clearSpotlight();
    setError(false);
    setAnchor(nextAnchor);
  }

  function togglePinned(key: SalesBreakdownKey) {
    setPinnedMethod((current) => (current === key ? null : key));
  }

  function clearHover(key: SalesBreakdownKey) {
    setHoverMethod((current) => (current === key ? null : current));
  }

  return (
    <Card
      className={CARD_CLASS}
      aria-label={salesDict.title}
      onKeyDown={(event) => {
        if (event.key === "Escape") clearSpotlight();
      }}
    >
      <style>{`
        @keyframes sales-donut-in {
          from { transform: scale(.94); opacity: .4; }
          to { transform: scale(1); opacity: 1; }
        }
        @keyframes sales-center-pop {
          0% { transform: scale(.93); opacity: .55; }
          55% { transform: scale(1.035); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        .sales-donut-enter { animation: sales-donut-in 420ms cubic-bezier(.22,.85,.3,1) both; }
        .sales-center-pop { animation: sales-center-pop 420ms cubic-bezier(.22,.9,.3,1) both; }
        @media (prefers-reduced-motion: reduce) {
          .sales-donut-enter, .sales-center-pop { animation: none; }
        }
      `}</style>

      <div className="flex items-start justify-between gap-3 px-4 pb-3.5 pt-4 sm:px-6 sm:pt-[18px]">
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold tracking-[-0.01em] text-heading">{salesDict.title}</h2>
          <p className="mt-0.5 text-xs text-muted-fg">{salesDict.subtitle}</p>
        </div>
        {report.isLive && (
          <span
            className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#BFE8D0] bg-[#E4F8EC] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.07em] text-[#0B6B3A]"
            title={salesDict.live}
          >
            <span className="relative flex size-1.5" aria-hidden="true">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#12A45B] opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-1.5 rounded-full bg-[#12A45B]" />
            </span>
            {salesDict.live}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[#EEF3F0] bg-[#FCFDFC] px-4 py-3 sm:px-6">
        <div
          role="tablist"
          aria-label={salesDict.periodTypeLabel}
          className="inline-flex w-full items-center gap-0.5 rounded-[11px] border border-border-subtle bg-[#F3F7F4] p-[3px] sm:w-auto"
        >
          {SALES_MODES.map((item) => {
            const active = mode === item;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleModeChange(item)}
                className={cn(
                  "flex-1 cursor-pointer rounded-lg px-3.5 py-1.5 text-center text-[12.5px] font-semibold whitespace-nowrap transition-all outline-none focus-visible:ring-3 focus-visible:ring-primary/20 sm:flex-initial",
                  active
                    ? "bg-white text-primary shadow-[0_1px_2px_rgba(16,44,30,0.06),0_3px_10px_rgba(16,44,30,0.08)]"
                    : "text-[#5E7065] hover:text-heading"
                )}
              >
                {salesDict.modes[item]}
              </button>
            );
          })}
        </div>

        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <button
            type="button"
            aria-label={salesDict.previousPeriod}
            disabled={prevDisabled}
            onClick={() => handleShift(-1)}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border-subtle bg-white text-heading transition-colors outline-none hover:bg-[#F3F7F4] focus-visible:ring-3 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:opacity-35"
          >
            <ChevronLeft className="size-[15px] rtl:rotate-180" aria-hidden="true" />
          </button>
          <label className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-white px-2.5 transition-colors focus-within:border-[#A9D7BC] focus-within:ring-3 focus-within:ring-primary/10 sm:flex-initial">
            <CalendarDays className="size-3.5 shrink-0 text-muted-fg" aria-hidden="true" />
            <input
              type="date"
              aria-label={salesDict.pickDate}
              value={anchor}
              min={SALES_MIN_DATE_KEY}
              max={todayKey}
              onChange={(event) => handleDateChange(event.target.value)}
              className="min-w-0 flex-1 cursor-pointer bg-transparent p-0 text-[12px] font-semibold text-heading tabular-nums outline-none sm:w-[122px]"
            />
          </label>
          <button
            type="button"
            aria-label={salesDict.nextPeriod}
            disabled={nextDisabled}
            onClick={() => handleShift(1)}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border-subtle bg-white text-heading transition-colors outline-none hover:bg-[#F3F7F4] focus-visible:ring-3 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:opacity-35"
          >
            <ChevronRight className="size-[15px] rtl:rotate-180" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={todayDisabled}
            onClick={handleToday}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-white px-2.5 text-[11.5px] font-semibold whitespace-nowrap text-heading transition-colors outline-none hover:bg-[#F3F7F4] focus-visible:ring-3 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:opacity-45"
          >
            {salesDict.today}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="border-b border-[#EEF3F0] bg-[#FFF8F7] px-4 py-2.5 text-xs text-red-600 sm:px-6">
          {salesDict.loadError}
        </p>
      )}

      <div
        className={cn(
          "grid grid-cols-1 items-center gap-5 px-4 py-6 transition-opacity sm:px-6 sm:py-7 md:grid-cols-2 md:gap-6 lg:px-7",
          loading && "opacity-55"
        )}
        aria-busy={loading}
      >
        <div className="flex justify-center">
          <div
            key={`${report.mode}:${report.startDate}:${report.endDate}`}
            className="sales-donut-enter relative aspect-square w-[232px] max-w-full sm:w-[270px]"
            onMouseLeave={() => setHoverMethod(null)}
          >
            <svg viewBox="0 0 200 200" className="size-full overflow-visible" aria-hidden="true" focusable="false">
              <g transform="rotate(-90 100 100)">
                <circle
                  cx="100"
                  cy="100"
                  r={DONUT_RADIUS}
                  fill="none"
                  stroke="#EEF3F0"
                  strokeWidth={DONUT_STROKE}
                />
                {segments.map((segment) => {
                  const highlighted = focusedMethod === segment.key;
                  const dimmed = focusedMethod !== null && !highlighted;
                  return (
                    <circle
                      key={segment.key}
                      cx="100"
                      cy="100"
                      r={DONUT_RADIUS}
                      fill="none"
                      stroke={METHOD_COLOR[segment.key]}
                      strokeWidth={highlighted ? 32 : DONUT_STROKE}
                      strokeDasharray={`${segment.dash} ${segment.rest}`}
                      strokeDashoffset={-segment.offset}
                      strokeLinecap="butt"
                      className="cursor-pointer"
                      style={{
                        opacity: dimmed ? 0.22 : 1,
                        transition:
                          "stroke-dasharray 420ms cubic-bezier(.22,.85,.3,1), stroke-dashoffset 420ms cubic-bezier(.22,.85,.3,1), opacity 180ms ease, stroke-width 180ms ease",
                      }}
                      onMouseEnter={() => setHoverMethod(segment.key)}
                      onClick={() => togglePinned(segment.key)}
                    />
                  );
                })}
              </g>
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
              <span className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-muted-fg">
                {centerLabel}
              </span>
              <strong
                key={centerKey}
                className="sales-center-pop mt-1 font-bold leading-[1.12] tracking-[-0.035em] text-heading tabular-nums"
                style={{ fontSize: centerFontSize }}
              >
                {centerAmountText}
              </strong>
              <span className="mt-1 text-[10px] font-bold uppercase tracking-[0.08em] text-muted-fg">
                {focusedMethod
                  ? `${salesDict.currency} · ${focusedShare.toFixed(1)}%`
                  : salesDict.currency}
              </span>
            </div>
          </div>
        </div>

        <div className="min-w-0">
          <div>
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-heading">{periodHeading}</h3>
            <p className="mt-0.5 text-[11.5px] text-muted-fg">{receiptsSub}</p>
          </div>

          {totalAmount > 0 ? (
            <>
              <div className="mt-3 flex flex-col gap-1">
                {visibleMethods.map((key) => {
                  const bucket = totals[key];
                  const amount = Number(bucket.amount) || 0;
                  const share = totalAmount > 0 ? (amount / totalAmount) * 100 : 0;
                  const isSpotlighted = focusedMethod === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={pinnedMethod === key}
                      onMouseEnter={() => setHoverMethod(key)}
                      onMouseLeave={() => clearHover(key)}
                      onFocus={() => setHoverMethod(key)}
                      onBlur={() => clearHover(key)}
                      onClick={() => togglePinned(key)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors outline-none focus-visible:ring-3 focus-visible:ring-primary/20",
                        isSpotlighted
                          ? "border-[#E3EDE6] bg-[#F3F7F4]"
                          : "border-transparent hover:border-[#E3EDE6] hover:bg-[#F3F7F4]"
                      )}
                    >
                      <span
                        className="size-[11px] shrink-0 rounded-full"
                        style={{ backgroundColor: METHOD_COLOR[key] }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-semibold leading-tight text-heading">
                          {salesDict.methods[key]}
                        </span>
                        <span className="mt-0.5 block text-[10.5px] text-muted-fg">
                          {salesDict.receiptsCount(bucket.receipts)}
                        </span>
                      </span>
                      <span className="shrink-0 text-end">
                        <span className="block whitespace-nowrap text-[14px] font-bold leading-tight text-heading tabular-nums">
                          {money(amount)}
                          <small className="ms-0.5 text-[9px] font-bold uppercase tracking-[0.05em] text-muted-fg">
                            {salesDict.currency}
                          </small>
                        </span>
                        <span
                          className={cn(
                            "mt-1 inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-extrabold tabular-nums",
                            PERCENT_BADGE[key]
                          )}
                        >
                          {share.toFixed(1)}%
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 px-1 text-[10.5px] leading-relaxed text-muted-fg">{salesDict.creditNote}</p>
            </>
          ) : (
            <div className="mt-3 flex flex-col gap-0.5 rounded-xl border border-dashed border-[#D5E3DA] bg-[#FCFDFC] px-4 py-4">
              <strong className="text-[13px] font-semibold text-heading">{salesDict.emptyTitle}</strong>
              <span className="text-[11.5px] leading-relaxed text-muted-fg">{salesDict.emptyHint}</span>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
