"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LifetimeRevenuePlaque } from "@/components/admin/admin-company-snapshot";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";
import { HqFounderNav } from "@/components/admin/hq-founder-nav";
import { AmbientStage } from "@/components/craft/ambient-stage";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import {
  BUSINESS_PULSE_PERIODS,
  type BusinessPulsePeriod,
  type BusinessPulseSnapshot,
  type BusinessPulseSourceHealth,
  type BusinessPulseYearOverYearComparison,
} from "@/lib/admin/business-pulse";
import { useAdminUnlockedState } from "@/lib/admin/use-admin-unlocked-state";

function money(cents: number, compact = false): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
    notation: compact ? "compact" : "standard",
  }).format(cents / 100);
}

function dateTime(value: string | null): string {
  if (!value) return "No event recorded";
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return "Unknown";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
    timeZoneName: "short",
  }).format(instant);
}

function SourceCard({ source }: { source: BusinessPulseSourceHealth }) {
  const tone =
    source.status === "healthy"
      ? "bg-emerald-300"
      : source.status === "attention"
        ? "bg-amber-300"
        : source.status === "idle"
          ? "bg-sky-300"
          : "bg-white/25";
  const label = source.status.replace("_", " ");
  return (
    <article className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-[#f5f2eb]">{source.label}</p>
        <span className="inline-flex items-center gap-2 text-[9px] uppercase tracking-[0.14em] text-white/42">
          <span className={`h-2 w-2 rounded-full ${tone}`} />
          {label}
        </span>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-white/42">{source.detail}</p>
      <p className="mt-3 text-[10px] text-white/28">
        {source.lastEventAt ? `${source.label === "Jobber" ? "Latest visit observed" : "Last event"} ${dateTime(source.lastEventAt)}` : null}
      </p>
    </article>
  );
}

function MetricCard({
  label,
  value,
  detail,
  accent = false,
}: {
  label: string;
  value: string;
  detail: string;
  accent?: boolean;
}) {
  return (
    <article className="rounded-[1.45rem] border border-white/[0.08] bg-[linear-gradient(145deg,rgba(255,255,255,0.035),rgba(255,255,255,0.012))] p-5">
      <p className="text-[10px] uppercase tracking-[0.18em] text-white/38">{label}</p>
      <p
        className={`mt-2 font-serif text-3xl font-light tabular-nums sm:text-4xl ${accent ? "text-accent" : "text-[#f5f2eb]"}`}
      >
        {value}
      </p>
      <p className="mt-3 text-xs leading-relaxed text-white/38">{detail}</p>
    </article>
  );
}

function monthYearLabel(monthKey: string | null): string {
  if (!monthKey) return "the first available month";
  const instant = new Date(`${monthKey}-15T12:00:00.000Z`);
  if (Number.isNaN(instant.getTime())) return monthKey;
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(instant);
}

function signedPercentage(value: number): string {
  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(Math.abs(value));
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatted}%`;
}

function comparisonText(
  comparison: BusinessPulseYearOverYearComparison,
  compact = false,
): string {
  const timing = comparison.comparisonKind === "month_to_date" ? " MTD" : "";
  if (comparison.status === "unavailable") {
    return compact
      ? `No ${comparison.priorYear} baseline`
      : `No complete ${comparison.priorYear} baseline`;
  }
  if (comparison.status === "new") return `New${timing} vs ${comparison.priorYear}`;
  return `${signedPercentage(comparison.percentChange ?? 0)}${timing} vs ${comparison.priorYear}`;
}

function ComparisonBadge({
  comparison,
  compact = false,
}: {
  comparison: BusinessPulseYearOverYearComparison;
  compact?: boolean;
}) {
  const emphasis = comparison.status === "up" || comparison.status === "new";
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[9px] font-medium tabular-nums ${emphasis ? "border-accent/25 bg-accent/[0.08] text-accent" : "border-white/[0.08] bg-white/[0.025] text-white/42"}`}
    >
      {comparisonText(comparison, compact)}
    </span>
  );
}

function summarizeYearComparison(
  points: BusinessPulseSnapshot["monthlyRevenue"]["points"],
  metric: "revenue" | "arr",
): BusinessPulseYearOverYearComparison {
  const tracked = points.filter((point) => {
    if (point.isFutureMonth) return false;
    return metric === "revenue" ? point.hasSourceCoverage : point.hasArrCoverage;
  });
  const comparisons = tracked.map((point) =>
    metric === "revenue" ? point.revenueYearOverYear : point.arrYearOverYear,
  );
  const priorYear = points[0]?.year ? points[0].year - 1 : new Date().getFullYear() - 1;
  const comparisonKind = comparisons.some(
    (comparison) => comparison.comparisonKind === "month_to_date",
  )
    ? "month_to_date"
    : "full_month";
  const throughDay =
    comparisons.find((comparison) => comparison.throughDay)?.throughDay ?? null;
  if (
    tracked.length === 0 ||
    comparisons.some((comparison) => comparison.priorValueCents === null)
  ) {
    return {
      priorYear,
      priorValueCents: null,
      percentChange: null,
      status: "unavailable",
      comparisonKind,
      throughDay,
    };
  }
  const currentValueCents = tracked.reduce(
    (sum, point) =>
      sum + (metric === "revenue" ? point.paidRevenueCents : point.arrAddedCents),
    0,
  );
  const priorValueCents = comparisons.reduce(
    (sum, comparison) => sum + (comparison.priorValueCents ?? 0),
    0,
  );
  if (priorValueCents === 0) {
    return {
      priorYear,
      priorValueCents,
      percentChange: currentValueCents === 0 ? 0 : null,
      status: currentValueCents === 0 ? "flat" : "new",
      comparisonKind,
      throughDay,
    };
  }
  const percentChange =
    ((currentValueCents - priorValueCents) / priorValueCents) * 100;
  return {
    priorYear,
    priorValueCents,
    percentChange: Math.round(percentChange * 10) / 10,
    status: percentChange > 0 ? "up" : percentChange < 0 ? "down" : "flat",
    comparisonKind,
    throughDay,
  };
}

function MonthlyRevenueSection({
  snapshot,
  selectedYear,
  onSelectYear,
  loading,
}: {
  snapshot: BusinessPulseSnapshot | null;
  selectedYear: number | null;
  onSelectYear: (year: number) => void;
  loading: boolean;
}) {
  const revenue = snapshot?.monthlyRevenue;
  const workHistoryAvailable = snapshot?.coverage.jobberHistory === true;
  const arrAvailable = snapshot?.coverage.membershipArr === true;
  const years = revenue?.years ?? [];
  const effectiveYear =
    selectedYear && years.includes(selectedYear)
      ? selectedYear
      : (revenue?.currentYear ?? years.at(-1) ?? new Date().getFullYear());
  const months = (revenue?.points ?? []).filter(
    (point) => point.year === effectiveYear,
  );
  const revenueTracked = months.some((month) => !month.isFutureMonth && month.hasSourceCoverage);
  const yearTotal = months.reduce(
    (sum, month) => sum + (month.isFutureMonth ? 0 : month.paidRevenueCents),
    0,
  );
  const arrAdded = months.reduce(
    (sum, month) => sum + (month.isFutureMonth ? 0 : month.arrAddedCents),
    0,
  );
  const membershipsSold = months.reduce(
    (sum, month) => sum + (month.isFutureMonth ? 0 : month.membershipsSold),
    0,
  );
  const arrTrackedInYear = months.some(
    (month) => !month.isFutureMonth && month.hasArrCoverage,
  );
  const paidJobs = months.reduce(
    (sum, month) => sum + (month.isFutureMonth ? 0 : month.paidJobs),
    0,
  );
  const maxRevenue = Math.max(
    1,
    ...months.map((month) => (month.isFutureMonth ? 0 : month.paidRevenueCents)),
  );
  const revenueYearOverYear = summarizeYearComparison(months, "revenue");
  const arrYearOverYear = summarizeYearComparison(months, "arr");

  return (
    <section className="mt-12 overflow-hidden rounded-[2rem] border border-white/[0.08] bg-[#0d0c0a]/85 p-5 sm:p-7">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-accent/65">
            Work marked paid + membership ARR
          </p>
          <h2 className="mt-2 font-serif text-3xl text-[#f5f2eb] sm:text-4xl">
            Growth, month by month.
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/42">
            Each Jobber job marked paid is counted once, by first scheduled month, not payment date.
            Recurring visits are not counted separately.
            HomeAtlas ARR uses the signing month of currently qualified plans, not past cash collected.
            {revenue?.earliestRecordedMonth ? ` Jobber history begins in ${monthYearLabel(revenue.earliestRecordedMonth)}.` : ""}
            {revenue?.earliestArrMonth ? ` Qualified ARR history begins in ${monthYearLabel(revenue.earliestArrMonth)}.` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Performance year">
          {years.map((year) => (
            <button
              key={year}
              type="button"
              onClick={() => onSelectYear(year)}
              aria-pressed={effectiveYear === year}
              className={`min-h-10 rounded-full border px-4 py-2 text-[10px] uppercase tracking-[0.15em] transition ${effectiveYear === year ? "border-accent/40 bg-accent/[0.1] text-accent" : "border-white/10 text-white/42 hover:text-white"}`}
            >
              {year}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-7 grid gap-3 border-y border-white/[0.07] py-5 sm:grid-cols-3">
        <article className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
          <p className="text-[10px] uppercase tracking-[0.16em] text-white/35">
            {effectiveYear} work marked paid
          </p>
          <p className="mt-2 font-serif text-3xl tabular-nums text-accent">
            {!snapshot && loading ? "…" : !workHistoryAvailable ? "Unavailable" : revenueTracked ? money(yearTotal) : "Not tracked"}
          </p>
          <div className="mt-3">
            {workHistoryAvailable && revenueTracked ? <ComparisonBadge comparison={revenueYearOverYear} /> : null}
          </div>
          <p className="mt-3 text-[10px] text-white/30">
            {workHistoryAvailable && revenueTracked ? `${paidJobs} unique Jobber jobs marked paid` : "No confirmed coverage for this year."}
          </p>
        </article>
        <article className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
          <p className="text-[10px] uppercase tracking-[0.16em] text-white/35">
            {effectiveYear} qualified ARR added
          </p>
          <p className="mt-2 font-serif text-3xl tabular-nums text-[#f5f2eb]">
            {loading && !snapshot
              ? "…"
              : !arrAvailable
                ? "Unavailable"
                : arrTrackedInYear
                ? money(arrAdded)
                : "Not tracked"}
          </p>
          <div className="mt-3">
            {arrTrackedInYear && arrYearOverYear.status !== "unavailable" ? (
              <ComparisonBadge comparison={arrYearOverYear} />
            ) : (
              <span className="inline-flex rounded-full border border-white/[0.08] bg-white/[0.025] px-2.5 py-1 text-[9px] text-white/42">
                {arrTrackedInYear
                  ? "First tracked ARR year"
                  : `ARR history starts ${monthYearLabel(revenue?.earliestArrMonth ?? null)}`}
              </span>
            )}
          </div>
          <p className="mt-3 text-[10px] text-white/30">
            Signed contract + verified payment arrangement; cancelled plans excluded
          </p>
        </article>
        <article className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
          <p className="text-[10px] uppercase tracking-[0.16em] text-white/35">
            ARR-qualified members
          </p>
          <p className="mt-2 font-serif text-3xl tabular-nums text-[#f5f2eb]">
            {!snapshot && loading ? "…" : !arrAvailable ? "Unavailable" : arrTrackedInYear ? membershipsSold : "Not tracked"}
          </p>
          <p className="mt-3 text-xs leading-relaxed text-white/38">
            {arrTrackedInYear
              ? `Qualified plans adding ${money(arrAdded)} in current annualized value.`
              : "No HomeAtlas ARR history exists in this year."}
          </p>
        </article>
      </div>

      {months.length > 0 ? (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {months.map((month) => {
            const barWidth = (month.paidRevenueCents / maxRevenue) * 100;
            return (
              <article
                key={month.monthKey}
                className="rounded-2xl border border-white/[0.07] bg-black/20 p-4"
              >
                <div className="flex min-h-10 flex-wrap items-start justify-between gap-2">
                  <p className="text-[10px] uppercase tracking-[0.16em] text-white/38">
                    {month.monthLabel}
                  </p>
                  {!month.isFutureMonth && month.hasSourceCoverage ? (
                    <ComparisonBadge
                      comparison={month.revenueYearOverYear}
                      compact
                    />
                  ) : null}
                </div>
                <p className="mt-3 font-serif text-2xl tabular-nums text-[#f5f2eb]">
                  {month.isFutureMonth
                    ? "Upcoming"
                    : month.hasSourceCoverage
                    ? money(month.paidRevenueCents)
                    : "No data"}
                </p>
                <p className="mt-1 text-[9px] uppercase tracking-[0.12em] text-white/25">
                  Work marked paid
                </p>
                <div
                  className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.06]"
                  aria-hidden
                >
                  <div
                    className="h-full rounded-full bg-accent/75 transition-[width] duration-700"
                    style={{ width: `${month.isFutureMonth ? 0 : barWidth}%` }}
                  />
                </div>
                <p className="mt-3 text-[10px] text-white/28">
                  {month.isFutureMonth
                    ? "Not included in totals"
                    : month.hasSourceCoverage
                    ? `${month.paidJobs} paid ${month.paidJobs === 1 ? "job" : "jobs"}`
                    : workHistoryAvailable ? "Before Jobber history" : "Jobber history unavailable"}
                </p>
                <div className="mt-4 border-t border-white/[0.06] pt-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[9px] uppercase tracking-[0.12em] text-white/28">
                      Qualified ARR
                    </p>
                    <p className="font-serif text-lg tabular-nums text-accent/90">
                      {month.isFutureMonth
                        ? "—"
                        : month.hasArrCoverage
                          ? money(month.arrAddedCents)
                          : "Not tracked"}
                    </p>
                  </div>
                  <p className="mt-1 text-right text-[9px] text-white/25">
                    {month.isFutureMonth
                      ? "Upcoming"
                      : month.hasArrCoverage
                        ? `${month.membershipsSold} qualified ${month.membershipsSold === 1 ? "membership" : "memberships"}`
                        : arrAvailable ? "Before HomeAtlas ARR history" : "ARR unavailable"}
                  </p>
                  {!month.isFutureMonth &&
                  month.hasArrCoverage &&
                  month.arrYearOverYear.status !== "unavailable" ? (
                    <div className="mt-2 flex justify-end">
                      <ComparisonBadge comparison={month.arrYearOverYear} compact />
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="mt-6 rounded-2xl border border-dashed border-white/10 p-5 text-sm text-white/35">
          {loading ? "Loading monthly revenue…" : "No monthly Jobber revenue is available yet."}
        </p>
      )}
    </section>
  );
}

function PulseContent() {
  const [period, setPeriod] = useState<BusinessPulsePeriod>("current_month");
  const [storedSnapshot, setSnapshot] = useState<BusinessPulseSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [revenueYear, setRevenueYear] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const requestId = useRef(0);
  const latestPeriod = useRef(period);
  const snapshot = storedSnapshot?.range.preset === period ? storedSnapshot : null;

  const load = useCallback(async () => {
    const requestedPeriod = latestPeriod.current;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/business-pulse?period=${requestedPeriod}`, {
        headers: getAdminRequestHeaders(),
        cache: "no-store",
      });
      const body = (await response.json().catch(() => null)) as
        | BusinessPulseSnapshot
        | { error?: string }
        | null;
      if (!response.ok || !body || !("metrics" in body)) {
        throw new Error(body && "error" in body ? body.error : "Business Pulse could not load.");
      }
      if (id === requestId.current) setSnapshot(body);
    } catch (loadError) {
      if (id === requestId.current) setError(loadError instanceof Error ? loadError.message : "Business Pulse could not load.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const kickoff = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(kickoff);
  }, [load, period]);

  const selectPeriod = (next: BusinessPulsePeriod) => {
    if (next === period) return;
    latestPeriod.current = next;
    requestId.current++;
    setLoading(true);
    setError(null);
    setPeriod(next);
  };

  useEffect(() => {
    const refreshVisiblePage = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refreshVisiblePage, 60_000);
    document.addEventListener("visibilitychange", refreshVisiblePage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisiblePage);
    };
  }, [load]);

  const syncJobber = useCallback(async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const response = await fetch("/api/admin/care-operations/jobber/sync", {
        method: "POST",
        headers: getAdminRequestHeaders(),
        cache: "no-store",
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        throw new Error(body?.error || "Jobber sync did not finish.");
      }
      setSyncMessage("Jobber sync completed. Check the mirror timestamp below for the visit observation.");
      await load();
    } catch (syncError) {
      setSyncMessage(
        syncError instanceof Error ? syncError.message : "Jobber sync did not finish.",
      );
    } finally {
      setSyncing(false);
    }
  }, [load]);

  const metrics = snapshot?.metrics;
  const coverage = snapshot?.coverage;
  const jobLinkCoverage = coverage?.jobberWork && coverage.propertyLinks && metrics?.jobsBooked
    ? Math.round((metrics.classifiedJobs / metrics.jobsBooked) * 100)
    : null;
  const formatMetric = (available: boolean | undefined, cents: number | undefined) =>
    !snapshot && loading ? "…" : !available || cents === undefined ? "Unavailable" : money(cents);
  const membershipRevenueAvailable = coverage?.jobberPaid && coverage.propertyLinks;

  return (
    <AmbientStage className="min-h-screen px-4 py-8 text-foreground sm:px-6 sm:py-12">
      <div className="relative mx-auto max-w-7xl">
        <HqFounderNav />

        <header className="mt-10 overflow-hidden rounded-[2rem] border border-accent/15 bg-[radial-gradient(circle_at_82%_12%,rgba(201,184,150,0.16),transparent_34%),linear-gradient(145deg,rgba(20,18,14,0.97),rgba(6,6,6,0.99))] p-6 shadow-[0_28px_90px_rgba(0,0,0,0.38)] sm:p-9">
          <div className="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <p className="text-[10px] uppercase tracking-[0.26em] text-accent/70">
                HomeAtlas HQ
              </p>
              <h1 className="mt-4 font-serif text-4xl font-light leading-[1.02] text-[#f5f2eb] sm:text-6xl">
                Numbers
              </h1>
              <p className="mt-5 max-w-2xl text-sm leading-relaxed text-white/52 sm:text-base">
                Jobber shows scheduled work and invoice status. HomeAtlas tracks memberships and recorded payments. Work marked paid is not the same as cash in the bank.
              </p>
            </div>
            <div className="rounded-2xl border border-accent/15 bg-accent/[0.055] p-5 lg:min-w-[18rem]">
              <p className="text-[10px] uppercase tracking-[0.16em] text-accent/65">
                Paid work value · {snapshot?.range.label ?? "period"}
              </p>
              <p className="mt-2 font-serif text-4xl text-accent">
                {formatMetric(coverage?.jobberPaid, metrics?.paidWorkValueCents)}
              </p>
              <p className="mt-2 text-xs text-white/38">
                {coverage?.jobberPaid && metrics ? `${metrics.jobsMarkedPaid} unique Jobber jobs marked paid` : "Payment status not available for this period."}
              </p>
            </div>
          </div>
        </header>

        <LifetimeRevenuePlaque snapshot={storedSnapshot} loading={loading} />

        <section className="mt-6 flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-black/20 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {BUSINESS_PULSE_PERIODS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => selectPeriod(option.value)}
                aria-pressed={period === option.value}
                className={`min-h-10 rounded-full border px-4 py-2 text-[10px] uppercase tracking-[0.15em] transition ${period === option.value ? "border-accent/40 bg-accent/[0.1] text-accent" : "border-white/10 text-white/42 hover:text-white"}`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void syncJobber()}
              disabled={syncing}
              className="min-h-10 rounded-full border border-white/10 px-4 py-2 text-[10px] uppercase tracking-[0.14em] text-white/52 transition hover:border-accent/30 hover:text-accent disabled:opacity-40"
            >
              {syncing ? "Syncing Jobber…" : "Sync Jobber now"}
            </button>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="min-h-10 rounded-full bg-accent px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-black disabled:opacity-40"
            >
              {loading ? "Refreshing…" : "Refresh numbers"}
            </button>
          </div>
        </section>

        {snapshot ? (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-white/55" aria-live="polite">
            <p>Dashboard checked {dateTime(snapshot.generatedAt)}</p>
            <p className={snapshot.sources.jobber.status === "attention" ? "text-amber-200" : undefined}>
              {snapshot.sources.jobber.status === "attention" ? "Jobber needs attention. " : ""}Jobber mirror: {snapshot.sources.jobber.lastEventAt ? dateTime(snapshot.sources.jobber.lastEventAt) : "No recent observation"}
            </p>
          </div>
        ) : null}

        {error ? (
          <p className="mt-4 rounded-2xl border border-red-400/20 bg-red-400/[0.06] p-4 text-sm text-red-200">
            {error}{snapshot ? " Showing the last loaded numbers for this period." : ""}
          </p>
        ) : null}
        {syncMessage ? (
          <p className="mt-4 rounded-2xl border border-accent/15 bg-accent/[0.05] p-4 text-sm text-accent/80">
            {syncMessage}
          </p>
        ) : null}

        {snapshot?.warnings.length ? (
          <section className="mt-10 rounded-[1.5rem] border border-amber-300/15 bg-amber-300/[0.045] p-5">
            <p className="text-[10px] uppercase tracking-[0.18em] text-amber-200/70">Accuracy notes</p>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-amber-100/55">
              {snapshot.warnings.map((warning) => (
                <li key={warning}>• {warning}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="mt-10 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <MetricCard
            label="Completed work"
            value={formatMetric(coverage?.jobberWork, metrics?.completedWorkValueCents)}
            detail={coverage?.jobberWork && metrics ? `${metrics.jobsCompleted} unique jobs marked complete in the service period.` : "Jobber schedule data required."}
          />
          <MetricCard
            label="Scheduled job value"
            value={formatMetric(coverage?.jobberWork, metrics?.bookedWorkValueCents)}
            detail={coverage?.jobberWork && metrics ? `${metrics.jobsBooked} unique jobs in the selected dates, including completed work.` : "Jobber schedule data required."}
          />
          <MetricCard
            label="Qualified membership ARR"
            value={formatMetric(coverage?.membershipArr, metrics?.activeArrCents)}
            detail={coverage?.membershipArr && metrics ? `${metrics.activeMembers} currently qualified plans; not filtered by period.` : "Membership and agreement data required."}
            accent
          />
          <MetricCard
            label="Qualified membership MRR"
            value={formatMetric(coverage?.membershipArr, metrics ? Math.round(metrics.activeArrCents / 12) : undefined)}
            detail="Qualified active ARR divided by 12; normalized run rate, not cash collected this month."
            accent
          />
          <MetricCard
            label="Qualified ARR added"
            value={formatMetric(coverage?.membershipArr, metrics?.arrAddedCents)}
            detail={coverage?.membershipArr && metrics ? `${metrics.membershipsSold} currently qualified plans signed during this period.` : "Membership and agreement data required."}
            accent
          />
        </section>

        <MonthlyRevenueSection
          snapshot={snapshot}
          selectedYear={revenueYear}
          onSelectYear={setRevenueYear}
          loading={loading}
        />

        <section className="mt-12 grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
          <article className="rounded-[2rem] border border-white/[0.08] bg-[#0d0c0a]/85 p-5 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-accent/65">
                  Revenue composition
                </p>
                <h2 className="mt-2 font-serif text-3xl text-[#f5f2eb]">
                  Membership-linked work
                </h2>
              </div>
              <span className="rounded-full border border-white/10 px-3 py-1.5 text-[10px] text-white/42">
                {jobLinkCoverage === null ? "No link coverage to show" : `${jobLinkCoverage}% job-link coverage`}
              </span>
            </div>
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              <MetricCard
                label="Membership-linked paid"
                value={formatMetric(membershipRevenueAvailable, metrics?.membershipPaidWorkValueCents)}
                detail="Paid Jobber work whose property is actively linked to a membership."
                accent
              />
              <MetricCard
                label="Not membership-linked"
                value={formatMetric(membershipRevenueAvailable, metrics?.unclassifiedPaidWorkValueCents)}
                detail="No active membership property link found. This does not establish one-time work."
              />
              <MetricCard
                label="HomeAtlas collected"
                value={formatMetric(coverage?.collections, metrics?.homeAtlasMembershipCollectedCents)}
                detail="Recorded membership collections and confirmed add-on checkout payments; not added to Jobber totals."
              />
            </div>
            <div className="mt-6 h-2 overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-accent/70 to-[#f5e8c2] transition-[width] duration-700"
                style={{ width: `${jobLinkCoverage ?? 0}%` }}
              />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-white/35">
              A linked property can still have separately booked work; this split is by property link, not by contract.
            </p>
          </article>

          <article className="rounded-[2rem] border border-white/[0.08] bg-[#0d0c0a]/85 p-5 sm:p-7">
            <p className="text-[10px] uppercase tracking-[0.2em] text-accent/65">
              Demand
            </p>
            <h2 className="mt-2 font-serif text-3xl text-[#f5f2eb]">Lead source mix</h2>
            <p className="mt-3 text-sm text-white/42">
              {coverage?.leads && metrics ? `${metrics.leads} leads entered HomeAtlas during this period.` : "Lead intake data unavailable."}
            </p>
            <div className="mt-6 space-y-3">
              {coverage?.leads && (snapshot?.leadMix ?? []).length > 0 ? (
                snapshot?.leadMix.map((source) => (
                  <div key={source.source} className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-black/20 px-4 py-3">
                    <span className="text-sm text-white/58">{source.source.replaceAll("_", " ")}</span>
                    <span className="font-serif text-xl text-[#f5f2eb]">{source.count}</span>
                  </div>
                ))
              ) : (
                <p className="rounded-xl border border-dashed border-white/10 p-4 text-sm text-white/35">
                  {coverage?.leads ? "No leads were recorded in this period." : "Lead source mix could not be confirmed."}
                </p>
              )}
            </div>
          </article>
        </section>

        <section className="mt-12">
          <div>
            <p className="text-[10px] uppercase tracking-[0.2em] text-accent/65">Data health</p>
            <h2 className="mt-2 font-serif text-3xl text-[#f5f2eb]">Trust before totals</h2>
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {snapshot
              ? Object.values(snapshot.sources).map((source) => (
                  <SourceCard key={source.label} source={source} />
                ))
              : null}
          </div>
          <p className="mt-3 text-xs text-white/30">
            While this tab is open, the dashboard checks stored data once a minute. Jobber updates separately through webhooks and the scheduled reconciliation job.
          </p>
        </section>

        <section className="mt-12 grid gap-5 xl:grid-cols-2">
          <article className="rounded-[2rem] border border-white/[0.08] bg-black/20 p-5 sm:p-7">
            <p className="text-[10px] uppercase tracking-[0.2em] text-accent/65">Jobber drill-down</p>
            <h2 className="mt-2 font-serif text-2xl text-[#f5f2eb]">Recent work in period</h2>
            <div className="mt-5 space-y-2">
              {(coverage?.jobberWork ? snapshot?.recentJobs ?? [] : []).slice(0, 10).map((job) => (
                <div key={job.externalJobId} className="grid gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div>
                    <p className="text-sm text-[#f5f2eb]">{job.customerName}</p>
                    <p className="mt-1 text-xs text-white/35">
                      {job.jobNumber ? `Job #${job.jobNumber} · ` : ""}{job.title} · {dateTime(job.serviceAt)}
                    </p>
                  </div>
                  <div className="sm:text-right">
                    <p className="font-serif text-xl text-[#f5f2eb]">{money(job.amountCents)}</p>
                    <p className="text-[9px] uppercase tracking-[0.12em] text-white/32">
                      {job.invoiceStatus === "permission_hidden" ? "Invoice status unavailable" : job.invoiceStatus} · {coverage?.propertyLinks ? (job.membershipAssociated ? "member-linked" : "unclassified") : "link data unavailable"}
                    </p>
                  </div>
                </div>
              ))}
              {!coverage?.jobberWork || !snapshot?.recentJobs.length ? (
                <p className="rounded-xl border border-dashed border-white/10 p-4 text-sm text-white/35">{coverage?.jobberWork ? "No Jobber work in this period." : "Jobber work is unavailable."}</p>
              ) : null}
            </div>
          </article>

          <article className="rounded-[2rem] border border-white/[0.08] bg-black/20 p-5 sm:p-7">
            <p className="text-[10px] uppercase tracking-[0.2em] text-accent/65">Membership drill-down</p>
            <h2 className="mt-2 font-serif text-2xl text-[#f5f2eb]">Contracts signed in period</h2>
            <div className="mt-5 space-y-2">
              {(coverage?.membershipArr ? snapshot?.recentMembershipSales ?? [] : []).slice(0, 10).map((sale) => (
                <div key={sale.membershipId} className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                  <div>
                    <p className="text-sm text-[#f5f2eb]">{sale.customerName}</p>
                    <p className="mt-1 text-xs text-white/35">Signed {dateTime(sale.signedAt)}</p>
                  </div>
                  <p className="font-serif text-xl text-accent">{money(sale.annualizedValueCents)} ARR</p>
                </div>
              ))}
              {!coverage?.membershipArr || !snapshot?.recentMembershipSales.length ? (
                <p className="rounded-xl border border-dashed border-white/10 p-4 text-sm text-white/35">{coverage?.membershipArr ? "No currently qualified plans were signed in this period." : "Membership data is unavailable."}</p>
              ) : null}
            </div>
          </article>
        </section>

        <details className="mb-20 mt-12 rounded-[1.5rem] border border-white/[0.08] bg-white/[0.02] p-5">
          <summary className="cursor-pointer text-sm font-medium text-[#f5f2eb]">How every number is defined</summary>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {snapshot?.definitions.map((definition) => (
              <article key={definition.label} className="rounded-xl border border-white/[0.07] bg-black/20 p-4">
                <p className="text-sm text-accent">{definition.label}</p>
                <p className="mt-2 text-xs leading-relaxed text-white/42">{definition.definition}</p>
              </article>
            ))}
          </div>
          <p className="mt-5 text-xs leading-relaxed text-white/32">
            GoHighLevel can later add campaign and call attribution. It should not become the financial ledger or create a second customer identity.
          </p>
        </details>
      </div>
    </AmbientStage>
  );
}

export function BusinessPulsePage() {
  const [unlocked, setUnlocked] = useAdminUnlockedState();
  if (!unlocked) return <AdminPinGate onUnlock={() => setUnlocked(true)} />;
  return <PulseContent />;
}
