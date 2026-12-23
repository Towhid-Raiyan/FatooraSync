"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { CostEntryDialog } from "@/components/statistics/cost-entry-dialog";
import { useLocale } from "@/lib/i18n/language-provider";
import { useToast } from "@/lib/toast/toast-provider";
import { cn } from "@/lib/utils";
import {
  costingDateKeyToUtcDate,
  canGoCostingPeriod,
  shiftCostingAnchor,
} from "@/lib/statistics/costing-period";
import {
  COSTING_CATEGORY_COLORS,
  COSTING_CATEGORY_KEYS,
  COSTING_MODES,
  type CostingCategoryKey,
  type CostingEntryDto,
  type CostingMode,
  type CostingReport,
} from "@/lib/statistics/costing-types";
import { isSupportedSalesDateKey } from "@/lib/statistics/sales-period";

const CARD_CLASS =
  "overflow-hidden rounded-[14px] border border-border-subtle bg-white shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]";
const KPI_CLASS =
  "rounded-[14px] border border-border-subtle bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]";
const ICON_BUTTON_CLASS =
  "grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border-subtle bg-white text-heading transition-colors outline-none hover:bg-[#F3F7F4] focus-visible:ring-3 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:opacity-35";
const TODAY_BUTTON_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-white px-2.5 text-[11.5px] font-semibold whitespace-nowrap text-heading transition-colors outline-none hover:bg-[#F3F7F4] focus-visible:ring-3 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:opacity-45";

// Small visual gap between donut segments, in percent of the circumference.
const DONUT_GAP_PCT = 0.35;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function sumCents(entries: readonly CostingEntryDto[]): number {
  return entries.reduce((total, entry) => total + Math.round(Number(entry.amount) * 100), 0);
}

interface DayGroup {
  date: string;
  entries: CostingEntryDto[];
  totalCents: number;
}

export function CostingPanel({ initial }: { initial: CostingReport }) {
  const { dict, locale } = useLocale();
  const { toast } = useToast();
  const costingDict = dict.statistics.costing;
  const dateLocale = locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB";

  const moneyFormatter = useMemo(
    () =>
      new Intl.NumberFormat(dateLocale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [dateLocale]
  );
  const formatMoney = useCallback(
    (value: number) => moneyFormatter.format(Number.isFinite(value) ? value : 0),
    [moneyFormatter]
  );

  const formatDate = useCallback(
    (dateKey: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(dateLocale, { ...options, timeZone: "UTC" }).format(
        costingDateKeyToUtcDate(dateKey)
      ),
    [dateLocale]
  );

  const formatSar = useCallback(
    (value: number) => `${formatMoney(value)} ${costingDict.currency}`,
    [formatMoney, costingDict.currency]
  );
  const formatCentsSar = useCallback(
    (cents: number) => formatSar(cents / 100),
    [formatSar]
  );

  const [mode, setMode] = useState<CostingMode>(initial.mode);
  const [anchor, setAnchor] = useState(initial.anchorDate);
  const [report, setReport] = useState<CostingReport>(initial);
  const [todayKey, setTodayKey] = useState(initial.today);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<CostingEntryDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CostingEntryDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const skipInitialFetch = useRef(true);
  const requestSeq = useRef(0);

  const loadCosting = useCallback(async (nextMode: CostingMode, nextAnchor: string) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ mode: nextMode, date: nextAnchor });
      const response = await fetch(`/api/statistics/costing?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("failed");
      const body = (await response.json()) as CostingReport;
      if (seq !== requestSeq.current) return;
      setReport(body);
      setTodayKey(body.today);
      setError(false);
    } catch {
      if (seq !== requestSeq.current) return;
      setError(true);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  // The server already supplied the initial report, so skip the redundant
  // fetch on mount and fetch whenever the period or a mutation changes.
  useEffect(() => {
    if (skipInitialFetch.current) {
      skipInitialFetch.current = false;
      return;
    }
    void loadCosting(mode, anchor);
  }, [mode, anchor, refreshKey, loadCosting]);

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);

  const entries = report.entries;
  const periodTotalCents = useMemo(() => sumCents(entries), [entries]);

  // Donut breakdown: categories with a non-zero total in the current period,
  // ordered largest first like the approved design.
  const categoryBreakdown = useMemo(() => {
    const totals = new Map<CostingCategoryKey, number>();
    for (const entry of entries) {
      totals.set(
        entry.category,
        (totals.get(entry.category) ?? 0) + Math.round(Number(entry.amount) * 100)
      );
    }
    return COSTING_CATEGORY_KEYS.map((key) => ({
      key,
      color: COSTING_CATEGORY_COLORS[key],
      cents: totals.get(key) ?? 0,
    }))
      .filter((row) => row.cents > 0)
      .sort((a, b) => b.cents - a.cents);
  }, [entries]);

  const donutSegments = useMemo(() => {
    if (periodTotalCents <= 0) return [];
    let offset = 0;
    return categoryBreakdown.map((row) => {
      const pct = (row.cents / periodTotalCents) * 100;
      const dash = Math.max(pct - DONUT_GAP_PCT, 0.4);
      const segment = { key: row.key, color: row.color, dash, offset };
      offset += pct;
      return segment;
    });
  }, [categoryBreakdown, periodTotalCents]);

  const dayGroups = useMemo<DayGroup[]>(() => {
    const groups = new Map<string, DayGroup>();
    // Latest day first; within a day the newest entry appears first.
    for (const entry of [...entries].reverse()) {
      let group = groups.get(entry.date);
      if (!group) {
        group = { date: entry.date, entries: [], totalCents: 0 };
        groups.set(entry.date, group);
      }
      group.entries.push(entry);
      group.totalCents += Math.round(Number(entry.amount) * 100);
    }
    return [...groups.values()];
  }, [entries]);

  // Bars: per-day totals for month view, per-month totals for year view.
  const bars = useMemo(() => {
    if (mode === "day") return null;
    const anchorDate = costingDateKeyToUtcDate(report.anchorDate);
    const year = anchorDate.getUTCFullYear();
    if (mode === "month") {
      const monthIndex = anchorDate.getUTCMonth();
      const month = monthIndex + 1;
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const byDay = new Map<string, number>();
      for (const entry of entries) {
        byDay.set(entry.date, (byDay.get(entry.date) ?? 0) + Math.round(Number(entry.amount) * 100));
      }
      const items = [];
      for (let day = 1; day <= lastDay; day++) {
        const dateKey = `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
        const monthShort = formatDate(dateKey, { month: "short" });
        items.push({
          key: dateKey,
          label: day === 1 || day % 5 === 0 || day === lastDay ? String(day) : "",
          cents: byDay.get(dateKey) ?? 0,
          tooltip: `${day} ${monthShort} — ${formatCentsSar(byDay.get(dateKey) ?? 0)}`,
          targetMode: "day" as const,
          targetAnchor: dateKey,
        });
      }
      const max = Math.max(...items.map((item) => item.cents), 1);
      return {
        title: costingDict.dailyTotals,
        hint: costingDict.clickDayHint,
        items: items.map((item) => ({
          ...item,
          heightPct: item.cents > 0 ? Math.max(4, Math.round((item.cents / max) * 100)) : 0,
        })),
      };
    }

    const byMonth = new Map<number, number>();
    for (const entry of entries) {
      const month = Number(entry.date.slice(5, 7));
      if (!Number.isFinite(month)) continue;
      byMonth.set(month, (byMonth.get(month) ?? 0) + Math.round(Number(entry.amount) * 100));
    }
    const items = [];
    for (let monthIndex = 0; monthIndex < 12; monthIndex++) {
      const month = monthIndex + 1;
      const monthKey = `${String(year).padStart(4, "0")}-${pad2(month)}-01`;
      const monthShort = formatDate(monthKey, { month: "short" });
      const monthLong = formatDate(monthKey, { month: "long" });
      const cents = byMonth.get(month) ?? 0;
      items.push({
        key: monthKey,
        label: monthShort.slice(0, 1),
        cents,
        tooltip: `${monthLong} ${year} — ${formatCentsSar(cents)}`,
        targetMode: "month" as const,
        targetAnchor: monthKey,
      });
    }
    const max = Math.max(...items.map((item) => item.cents), 1);
    return {
      title: costingDict.monthlyTotals,
      hint: costingDict.clickMonthHint,
      items: items.map((item) => ({
        ...item,
        heightPct: item.cents > 0 ? Math.max(4, Math.round((item.cents / max) * 100)) : 0,
      })),
    };
  }, [mode, report.anchorDate, entries, costingDict, formatDate, formatCentsSar]);

  const monthlySummary = useMemo(() => {
    if (mode !== "year") return [];
    const year = costingDateKeyToUtcDate(report.anchorDate).getUTCFullYear();
    const rows: { monthKey: string; label: string; count: number; totalCents: number }[] = [];
    for (let month = 12; month >= 1; month--) {
      const monthKey = `${String(year).padStart(4, "0")}-${pad2(month)}-01`;
      const monthEntries = entries.filter((entry) => entry.date.startsWith(monthKey.slice(0, 7)));
      if (monthEntries.length === 0) continue;
      rows.push({
        monthKey,
        label: formatDate(monthKey, { month: "long", year: "numeric" }),
        count: monthEntries.length,
        totalCents: sumCents(monthEntries),
      });
    }
    return rows;
  }, [mode, report.anchorDate, entries, formatDate]);

  const periodHeading =
    report.mode === "day"
      ? formatDate(report.startDate, {
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : report.mode === "month"
        ? formatDate(report.startDate, { month: "long", year: "numeric" })
        : formatDate(report.startDate, { year: "numeric" });

  const chartTitle =
    report.mode === "day"
      ? report.anchorDate === todayKey
        ? costingDict.chartToday
        : costingDict.chartDay(
            formatDate(report.anchorDate, { day: "numeric", month: "short" })
          )
      : report.mode === "month"
        ? costingDict.chartMonth(periodHeading)
        : costingDict.chartYear(periodHeading);

  const donutCaption =
    report.mode === "day"
      ? costingDict.dayTotal
      : report.mode === "month"
        ? costingDict.monthTotal
        : costingDict.yearTotal;

  const todayLabel = formatDate(todayKey, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const todayMonthLabel = formatDate(todayKey, { month: "long", year: "numeric" });
  const todayYearLabel = formatDate(todayKey, { year: "numeric" });

  const prevDisabled = !canGoCostingPeriod(mode, anchor, -1, todayKey);
  const nextDisabled = !canGoCostingPeriod(mode, anchor, 1, todayKey);
  const todayDisabled = anchor === todayKey;

  function handleModeChange(nextMode: CostingMode) {
    if (nextMode === mode) return;
    setError(false);
    setMode(nextMode);
  }

  function handleShift(direction: -1 | 1) {
    if (!canGoCostingPeriod(mode, anchor, direction, todayKey)) return;
    setError(false);
    setAnchor(shiftCostingAnchor(mode, anchor, direction, todayKey));
  }

  function handleToday() {
    if (anchor === todayKey) return;
    setError(false);
    setAnchor(todayKey);
  }

  function openAddDialog() {
    setEditingEntry(null);
    setDialogOpen(true);
  }

  function openEditDialog(entry: CostingEntryDto) {
    setEditingEntry(entry);
    setDialogOpen(true);
  }

  function handleSaved(saved: CostingEntryDto, action: "created" | "updated") {
    setDialogOpen(false);
    setEditingEntry(null);
    toast.success(action === "created" ? costingDict.savedToast : costingDict.updatedToast);
    const savedDate = isSupportedSalesDateKey(saved.date) ? saved.date : anchor;
    setError(false);
    setMode("day");
    setAnchor(savedDate);
    refresh();
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/costing-entries/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("failed");
      setDeleteTarget(null);
      toast.success(costingDict.deletedToast);
      refresh();
    } catch {
      setDeleteError(costingDict.deleteError);
    } finally {
      setDeleting(false);
    }
  }

  const donutTotal = periodTotalCents;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3.5">
        <div>
          <h2 className="text-[17px] font-bold tracking-[-0.01em] text-heading">
            {costingDict.title}
          </h2>
          <p className="mt-0.5 max-w-[560px] text-[12.5px] text-muted-fg">
            {costingDict.subtitle}
          </p>
        </div>
        <Button
          type="button"
          variant="primary"
          className="h-9 px-3.5 text-[13px] font-semibold"
          onClick={openAddDialog}
        >
          {costingDict.addCost}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className={KPI_CLASS}>
          <span className="block text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted-fg">
            {costingDict.kpiToday}
          </span>
          <strong className="mt-1.5 block text-[21px] font-bold tracking-[-0.02em] text-heading tabular-nums">
            {formatSar(Number(report.kpis.today.amount))}
          </strong>
          <small className="mt-0.5 block text-[11.5px] text-muted-fg">
            {costingDict.entriesCount(report.kpis.today.count)} · {todayLabel}
          </small>
        </div>
        <div className={KPI_CLASS}>
          <span className="block text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted-fg">
            {costingDict.kpiMonth}
          </span>
          <strong className="mt-1.5 block text-[21px] font-bold tracking-[-0.02em] text-heading tabular-nums">
            {formatSar(Number(report.kpis.month.amount))}
          </strong>
          <small className="mt-0.5 block text-[11.5px] text-muted-fg">
            {todayMonthLabel} · {costingDict.entriesCount(report.kpis.month.count)}
          </small>
        </div>
        <div className={KPI_CLASS}>
          <span className="block text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted-fg">
            {costingDict.kpiYear}
          </span>
          <strong className="mt-1.5 block text-[21px] font-bold tracking-[-0.02em] text-heading tabular-nums">
            {formatSar(Number(report.kpis.year.amount))}
          </strong>
          <small className="mt-0.5 block text-[11.5px] text-muted-fg">
            {todayYearLabel} · {costingDict.entriesCount(report.kpis.year.count)}
          </small>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-border-subtle bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(16,44,30,0.03),0_6px_16px_rgba(16,44,30,0.05)]">
        <div
          role="tablist"
          aria-label={costingDict.periodTypeLabel}
          className="inline-flex items-center gap-0.5 rounded-[11px] border border-border-subtle bg-[#F3F7F4] p-[3px]"
        >
          {COSTING_MODES.map((item) => {
            const active = mode === item;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleModeChange(item)}
                className={cn(
                  "cursor-pointer rounded-lg px-3.5 py-1.5 text-center text-[12.5px] font-semibold whitespace-nowrap transition-all outline-none focus-visible:ring-3 focus-visible:ring-primary/20",
                  active
                    ? "bg-white text-primary shadow-[0_1px_2px_rgba(16,44,30,0.06),0_3px_10px_rgba(16,44,30,0.08)]"
                    : "text-[#5E7065] hover:text-heading"
                )}
              >
                {costingDict.modes[item]}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 ms-auto">
          <button
            type="button"
            aria-label={costingDict.previousPeriod}
            disabled={prevDisabled}
            onClick={() => handleShift(-1)}
            className={ICON_BUTTON_CLASS}
          >
            <ChevronLeft className="size-[15px] rtl:rotate-180" aria-hidden="true" />
          </button>
          <span
            aria-live="polite"
            className="inline-flex min-w-[140px] items-center justify-center gap-1.5 px-1 text-center text-[13px] font-semibold text-heading"
          >
            <CalendarDays className="size-3.5 shrink-0 text-muted-fg" aria-hidden="true" />
            {periodHeading}
          </span>
          <button
            type="button"
            aria-label={costingDict.nextPeriod}
            disabled={nextDisabled}
            onClick={() => handleShift(1)}
            className={ICON_BUTTON_CLASS}
          >
            <ChevronRight className="size-[15px] rtl:rotate-180" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={todayDisabled}
            onClick={handleToday}
            className={TODAY_BUTTON_CLASS}
          >
            {costingDict.today}
          </button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-[#FFF8F7] px-3 py-2.5 text-xs text-red-600"
        >
          {costingDict.loadError}
        </p>
      )}

      <div
        className={cn(
          "grid grid-cols-1 items-start gap-3.5 transition-opacity lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]",
          loading && "opacity-55"
        )}
        aria-busy={loading}
      >
        <section className={cn(CARD_CLASS, "pb-[18px]")} aria-label={chartTitle}>
          <div className="flex items-center justify-between gap-2.5 px-[18px] pt-4">
            <h2 className="text-[15px] font-bold text-heading">{chartTitle}</h2>
            <span className="whitespace-nowrap rounded-full border border-[#D4E9DD] bg-[#E9F4EE] px-[9px] py-1 text-[11.5px] font-bold text-primary tabular-nums">
              {formatCentsSar(donutTotal)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-[22px] px-[18px] pb-2 pt-3.5">
            <div className="relative grid size-[176px] shrink-0 place-items-center">
              <svg viewBox="0 0 42 42" className="size-full -rotate-90" aria-hidden="true" focusable="false">
                <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#EEF3F0" strokeWidth="5.5" />
                {donutSegments.map((segment) => (
                  <circle
                    key={segment.key}
                    cx="21"
                    cy="21"
                    r="15.9155"
                    fill="none"
                    stroke={segment.color}
                    strokeWidth="5.5"
                    pathLength={100}
                    strokeDasharray={`${segment.dash} ${100 - segment.dash}`}
                    strokeDashoffset={-segment.offset}
                    strokeLinecap="butt"
                  />
                ))}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
                <small className="text-[10px] font-bold uppercase tracking-[0.07em] text-muted-fg">
                  {donutCaption}
                </small>
                <strong className="mt-0.5 text-[15px] font-bold text-heading tabular-nums">
                  {formatMoney(donutTotal / 100)}
                </strong>
                <span className="text-[9px] font-bold uppercase tracking-[0.05em] text-muted-fg">
                  {costingDict.currency}
                </span>
              </div>
            </div>

            <div className="flex min-w-[190px] flex-1 flex-col gap-[7px]">
              {categoryBreakdown.length === 0 ? (
                <div className="py-2.5 text-[13px] text-muted-fg">{costingDict.noEntries}</div>
              ) : (
                categoryBreakdown.map((row) => {
                  const pct = donutTotal > 0 ? Math.round((row.cents / donutTotal) * 100) : 0;
                  return (
                    <div key={row.key} className="flex items-center gap-2 text-[12.5px]">
                      <span
                        className="size-[9px] shrink-0 rounded-[3px]"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span className="flex-1 text-muted-fg">
                        {costingDict.categories[row.key]}
                      </span>
                      <span className="whitespace-nowrap font-semibold text-heading tabular-nums">
                        {formatCentsSar(row.cents)}
                      </span>
                      <span className="w-[38px] text-end text-[11.5px] text-muted-fg tabular-nums">
                        {pct}%
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {bars && (
            <div className="mx-[18px] mt-2.5 border-t border-border-subtle pt-3">
              <div className="mb-2 flex items-center justify-between gap-2.5">
                <h3 className="text-[12.5px] font-bold text-heading">{bars.title}</h3>
                <span className="text-[11px] text-muted-fg">{bars.hint}</span>
              </div>
              <div className="flex h-[122px] items-stretch gap-1 px-0.5 pt-1">
                {bars.items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    title={item.tooltip}
                    aria-label={item.tooltip}
                    onClick={() => {
                      setError(false);
                      setMode(item.targetMode);
                      setAnchor(item.targetAnchor);
                    }}
                    className="group flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end gap-[5px] outline-none"
                  >
                    <span className="flex min-h-0 w-full flex-1 items-end justify-center">
                      <span
                        className={cn(
                          "block w-full max-w-[22px] rounded-t-[4px] rounded-b-[2px] transition-all group-hover:brightness-110 group-focus-visible:ring-3 group-focus-visible:ring-primary/20",
                          item.cents > 0
                            ? "bg-gradient-to-b from-[#2F9B76] to-primary"
                            : "bg-[#E8E4DA]"
                        )}
                        style={{ height: item.cents > 0 ? `${item.heightPct}%` : "2px" }}
                      />
                    </span>
                    <span className="h-[11px] text-[9px] leading-[11px] text-muted-fg whitespace-nowrap">
                      {item.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className={CARD_CLASS} aria-label={costingDict.entriesTitle}>
          <div className="flex items-center justify-between gap-2.5 px-[18px] pb-2.5 pt-4">
            <h2 className="text-[15px] font-bold text-heading">
              {mode === "year" ? costingDict.monthlySummaryTitle : costingDict.entriesTitle}
            </h2>
            <span className="text-[11.5px] text-muted-fg">
              {costingDict.entriesCount(entries.length)}
            </span>
          </div>

          <div className="max-h-[610px] overflow-y-auto">
            {entries.length === 0 ? (
              <div className="px-[18px] py-[30px] text-center text-[13px] text-muted-fg">
                {costingDict.noEntries}
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-2.5 h-8 px-3 text-[12.5px] font-semibold"
                    onClick={openAddDialog}
                  >
                    {costingDict.addCost}
                  </Button>
                </div>
              </div>
            ) : mode === "year" ? (
              <div>
                {monthlySummary.map((row) => (
                  <button
                    key={row.monthKey}
                    type="button"
                    onClick={() => {
                      setError(false);
                      setMode("month");
                      setAnchor(row.monthKey);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2.5 border-t border-border-subtle px-[18px] py-3 text-start transition-colors outline-none hover:bg-[#F3F7F4] focus-visible:ring-3 focus-visible:ring-primary/20"
                  >
                    <span>
                      <span className="block text-[13px] font-semibold text-heading">
                        {row.label}
                      </span>
                      <span className="mt-0.5 block text-[11.5px] text-muted-fg">
                        {costingDict.entriesCount(row.count)}
                      </span>
                    </span>
                    <span className="text-end">
                      <span className="block font-bold text-heading tabular-nums">
                        {formatCentsSar(row.totalCents)}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-primary">
                        {costingDict.viewMonth}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div>
                {dayGroups.map((group) => (
                  <div key={group.date} className="border-t border-border-subtle">
                    <div className="flex items-center justify-between gap-2 bg-[#FBFCFB] px-[18px] pb-[5px] pt-2.5 text-[11.5px] font-semibold text-muted-fg">
                      <strong className="text-[12px] font-semibold text-heading">
                        {formatDate(group.date, {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                        {group.date === todayKey ? ` · ${costingDict.todayTag}` : ""}
                      </strong>
                      <span className="whitespace-nowrap font-bold text-primary tabular-nums">
                        {formatCentsSar(group.totalCents)}
                      </span>
                    </div>
                    {group.entries.map((entry) => {
                      const categoryLabel = costingDict.categories[entry.category];
                      return (
                        <div
                          key={entry.id}
                          className="flex items-start gap-2.5 border-t border-dashed border-[#EDF2EE] px-[18px] py-[9px]"
                        >
                          <span
                            className="mt-[5px] size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: COSTING_CATEGORY_COLORS[entry.category] }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium break-words text-heading">
                              {entry.note ?? categoryLabel}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-fg">
                              {categoryLabel} ·{" "}
                              {entry.paymentMethod === "BANK"
                                ? costingDict.paymentMethods.bank
                                : costingDict.paymentMethods.cash}
                            </div>
                          </div>
                          <div className="shrink-0 text-end">
                            <div className="text-[13px] font-bold whitespace-nowrap text-heading tabular-nums">
                              {formatSar(Number(entry.amount))}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              aria-label={dict.common.edit}
                              title={dict.common.edit}
                              onClick={() => openEditDialog(entry)}
                              className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-fg transition-colors outline-none hover:bg-[#F3F7F4] hover:text-heading focus-visible:ring-3 focus-visible:ring-primary/20"
                            >
                              <Pencil className="size-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={dict.common.delete}
                              title={dict.common.delete}
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(entry);
                              }}
                              className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-fg transition-colors outline-none hover:bg-[#FEF2F2] hover:text-red-600 focus-visible:ring-3 focus-visible:ring-primary/20"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <CostEntryDialog
        open={dialogOpen}
        entry={editingEntry}
        todayKey={todayKey}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingEntry(null);
        }}
        onSaved={handleSaved}
      />

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        title={costingDict.deleteConfirmTitle}
        description={costingDict.deleteConfirmDescription}
        details={
          deleteTarget
            ? [
                {
                  label: costingDict.categoryLabel,
                  value: costingDict.categories[deleteTarget.category],
                },
                {
                  label: costingDict.dateLabel,
                  value: formatDate(deleteTarget.date, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  }),
                },
                {
                  label: costingDict.amountLabel,
                  value: formatSar(Number(deleteTarget.amount)),
                },
              ]
            : []
        }
        error={deleteError}
        deleting={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
