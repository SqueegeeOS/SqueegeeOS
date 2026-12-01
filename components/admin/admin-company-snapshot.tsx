"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import { CUSTOMER_PLANS_LAUNCHED_AT, type ComparableJobberGrowth, type PlanEraWork } from "@/lib/admin/recorded-jobber-work";
import {
  jobberMirrorIsRecent,
  type BusinessPulseSnapshot,
} from "@/lib/admin/business-pulse";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
});
const exactDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatCents = (cents: number) => (cents % 100 === 0 ? dollars : exactDollars).format(cents / 100);
const observedAt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const sinceDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "long", day: "numeric", year: "numeric",
});

function PlanEraCard({
  title, dates, work, loading,
}: {
  title: string;
  dates: string;
  work: PlanEraWork | undefined;
  loading: boolean;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-emerald-100/15 bg-black/15 p-4 sm:p-5">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e9dbb5]">{title}</h2>
      <p className="mt-1 text-xs text-emerald-100/75">{dates}</p>
      <p className="mt-2 break-words font-serif text-3xl leading-tight tracking-tight tabular-nums sm:text-4xl">
        {loading ? "…" : work ? formatCents(work.amountCents) : "Unavailable"}
      </p>
      {work && <p className="mt-1 text-xs leading-relaxed text-emerald-100/75">
        {work.jobCount.toLocaleString("en-US")} completed {work.jobCount === 1 ? "job" : "jobs"}
        {work.markedPaidCents === null
          ? " · Paid status unavailable"
          : ` · ${formatCents(work.markedPaidCents)} marked paid in Jobber`}
      </p>}
    </div>
  );
}

const shortDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

function GrowthComparison({ growth }: { growth: ComparableJobberGrowth }) {
  const { current, prior } = growth;
  const percentChange = prior.amountCents > 0 ? (current.amountCents / prior.amountCents - 1) * 100 : null;
  const wholeChange = percentChange === null ? null : Math.round(percentChange);
  const changeLabel = wholeChange === null ? null
    : wholeChange === 0 ? "Flat vs. last year"
    : `${wholeChange > 0 ? "+" : "−"}${Math.abs(wholeChange)}% vs. last year`;
  const largest = Math.max(prior.amountCents, current.amountCents, 1);
  return (
    <section aria-labelledby="same-season-growth" className="mt-6 rounded-2xl border border-emerald-100/15 bg-black/15 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="same-season-growth" className="font-serif text-2xl">Same season, year over year</h2>
          <p className="mt-1 text-xs text-emerald-100/75">Completed one-time jobs in Jobber.</p>
        </div>
        {changeLabel && <p className={`rounded-full px-3 py-1 text-sm font-medium ${wholeChange !== null && wholeChange > 0 ? "bg-emerald-200/15 text-emerald-100" : "bg-white/10 text-white/85"}`}>{changeLabel}</p>}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {[prior, current].map((period, index) => {
          const dateLabel = `${shortDay.format(new Date(period.start))} – ${shortDay.format(new Date(period.through))}, ${period.through.slice(0, 4)}`;
          const range = period.start.slice(0, 4) === period.through.slice(0, 4)
            ? dateLabel
            : `${shortDay.format(new Date(period.start))}, ${period.start.slice(0, 4)} – ${shortDay.format(new Date(period.through))}, ${period.through.slice(0, 4)}`;
          return (
            <div key={period.start} className="min-w-0">
              <p className="text-xs text-emerald-100/75">{range}</p>
              <p className="mt-1 break-words font-serif text-3xl leading-tight tracking-tight tabular-nums">{formatCents(period.amountCents)}</p>
              <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className={`h-full rounded-full ${index === 0 ? "bg-[#e9dbb5]/60" : "bg-emerald-300"}`} style={{ width: `${period.amountCents / largest * 100}%` }} />
              </div>
              <p className="mt-2 text-xs text-emerald-100/75">
                {period.jobCount.toLocaleString("en-US")} {period.jobCount === 1 ? "job" : "jobs"}
                {period.jobCount > 0 ? ` · ${dollars.format(period.amountCents / period.jobCount / 100)} average ticket` : ""}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function LifetimeRevenuePlaque({
  snapshot, loading,
}: {
  snapshot: BusinessPulseSnapshot | null;
  loading: boolean;
}) {
  const data = snapshot?.source === "supabase" ? snapshot : null;
  const history = data?.recordedJobberWork;
  const total = history
    ? formatCents(history.amountCents + (data?.reviewedHousecallWork?.amountCents ?? 0))
    : loading ? "Loading…" : "Unavailable";
  const pricedJobs = history
    ? (history.jobCount + (data?.reviewedHousecallWork?.jobCount ?? 0)).toLocaleString("en-US")
    : null;
  const mirror = data?.sources.jobber.lastEventAt;
  const stale = !mirror || !jobberMirrorIsRecent(mirror, new Date());
  return (
    <section aria-labelledby="company-lifetime-revenue" className="hq-company-plaque relative isolate mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 overflow-hidden rounded-2xl border border-emerald-400/20 bg-[#102723] px-4 py-3 text-[#f6f6eb] sm:px-5">
      <div className="min-w-0">
        <h2 id="company-lifetime-revenue" className="text-[10px] font-semibold uppercase tracking-[0.17em] text-[#efd8ae]">Lifetime recorded revenue</h2>
        <p className="mt-1 break-words font-serif text-3xl leading-tight tracking-tight tabular-nums sm:text-4xl" aria-live="polite">{total}</p>
        <p className="mt-1 text-xs text-emerald-100/80">
          {pricedJobs ? `${pricedJobs} priced completed jobs · recorded history only` : "Recorded completed work, not cash collected."}
          {pricedJobs && stale ? " · Jobber may be behind" : ""}
        </p>
      </div>
      <Link href="/hq/overview" className="inline-flex min-h-11 items-center text-sm font-medium text-[#efd8ae] underline decoration-emerald-100/45 underline-offset-4">
        View revenue breakdown <span aria-hidden className="ml-2">→</span>
      </Link>
    </section>
  );
}

export function AdminCompanySnapshot({ compact = false }: { compact?: boolean } = {}) {
  const [data, setData] = useState<BusinessPulseSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let latest: AbortController | undefined;
    async function refresh() {
      latest?.abort();
      const controller = new AbortController();
      latest = controller;
      try {
        const response = await fetch("/api/admin/business-pulse?period=current_month", {
          headers: getAdminRequestHeaders(), cache: "no-store", signal: controller.signal,
        });
        const snapshot = response.ok ? await response.json() as BusinessPulseSnapshot : null;
        if (!controller.signal.aborted) setData(snapshot?.source === "supabase" ? snapshot : null);
      } catch {
        if (!controller.signal.aborted) setData(null);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void refresh();
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", visible);
    const timer = compact ? undefined : window.setInterval(visible, 60_000);
    return () => {
      latest?.abort();
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [compact]);

  const mirror = data?.sources.jobber.lastEventAt;
  const stale = !mirror || !jobberMirrorIsRecent(mirror, new Date());
  const history = data?.recordedJobberWork;
  const eras = data?.recordedPlanEras;
  const launch = new Date(eras?.launchedAt ?? CUSTOMER_PLANS_LAUNCHED_AT);
  const launchDate = sinceDate.format(launch);
  const beforeEnd = sinceDate.format(new Date(launch.getTime() - 1));
  const housecall = data?.reviewedHousecallWork;
  const growth = !stale ? data?.comparableJobberGrowth : null;
  const plans = data?.coverage.membershipArr ? data.metrics : null;
  const olderWorkCents = housecall?.amountCents ?? 0;
  const olderJobCount = housecall?.jobCount ?? 0;
  const total = loading ? "Loading…" : history ? formatCents(history.amountCents + olderWorkCents) : "Unavailable";
  const pricedJobs = history ? (history.jobCount + olderJobCount).toLocaleString("en-US") : null;
  if (compact) return <LifetimeRevenuePlaque snapshot={data} loading={loading} />;
  const firstDate = history ? sinceDate.format(new Date(
    olderJobCount && housecall
      ? Math.min(Date.parse(housecall.firstServiceAt), Date.parse(history.firstServiceAt))
      : history.firstServiceAt,
  )) : null;
  const before = eras ? {
    ...eras.before,
    amountCents: eras.before.amountCents + olderWorkCents,
    jobCount: eras.before.jobCount + olderJobCount,
  } : undefined;
  return (
    <section aria-labelledby="company-snapshot" className="hq-company-plaque relative isolate overflow-hidden rounded-[1.6rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-8">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full border border-[#e2c58d]/55 bg-black/15 text-[#ebd3a5]">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 8h14M8 11h8m-4 0v7m5-13h4m-2-2v4M3 16h4m-2-2v4"/>
          </svg>
        </span>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.23em] text-[#efd8ae]">Squeegee OS · Est. 2023</p>
          <p className="mt-0.5 text-[9px] uppercase tracking-[0.18em] text-emerald-100/75">SqueegeeKing operating record</p>
        </div>
      </div>
      <h1 id="company-snapshot" className="mt-4 font-serif text-2xl sm:text-3xl">What we’ve built</h1>
      <p className="mt-3 break-words font-serif text-[clamp(2.25rem,12vw,3rem)] leading-none tracking-tight sm:text-7xl lg:text-8xl" aria-live="polite">
        {loading ? "…" : total}
      </p>
      <p className="mt-3 text-sm text-emerald-100/85">
        {pricedJobs ? `Recorded completed work · ${pricedJobs} priced jobs` : "Recorded completed work."}
      </p>
      {growth ? <GrowthComparison growth={growth} /> : !loading && <p className="mt-5 text-xs text-emerald-100/75">Same-season comparison unavailable{stale ? " while Jobber is behind" : ""}.</p>}
      <section aria-labelledby="active-plan-value" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-100/15 px-4 py-3.5 sm:px-5">
        <div>
          <h2 id="active-plan-value" className="text-sm font-semibold text-[#e9dbb5]">Active service plans</h2>
          <p className="mt-1 text-xs text-emerald-100/75">Annual plan value with recurring additions, not cash collected.</p>
        </div>
        <p className="text-sm font-medium tabular-nums">
          {loading ? "…" : plans ? `${plans.activeMembers.toLocaleString("en-US")} active · ${formatCents(plans.activeArrCents)}/yr` : "Unavailable"}
        </p>
      </section>
      <details className="mt-4 text-xs leading-relaxed text-emerald-100/80">
        <summary className="w-fit cursor-pointer font-medium decoration-emerald-100/60 underline-offset-4 hover:underline">Before &amp; after plans · What’s included</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <PlanEraCard title="Before service plans" dates={firstDate ? `${firstDate} – ${beforeEnd}` : `Through ${beforeEnd}`} work={before} loading={loading} />
          <PlanEraCard title="Since service plans began" dates={`${launchDate} – present`} work={eras?.after} loading={loading} />
        </div>
        <p className="mt-2 max-w-xl">SqueegeeKing started in 2023. The first confirmed customer plan was signed {launchDate}.</p>
        {olderJobCount > 0 && <p className="mt-1 max-w-xl">Includes {formatCents(olderWorkCents)} across {olderJobCount} completed Housecall Pro jobs not found in Jobber. Some early jobs have no scheduled date; those use the recorded creation year.</p>}
        {housecall?.overlapReviewNeeded && <p className="mt-1 max-w-xl">Some Housecall Pro work is held out while possible Jobber overlap is reviewed.</p>}
        <p className="mt-1 max-w-xl">Jobber counts fully completed one-time jobs by their final scheduled service date. Recurring plan charges and unverified work are excluded. Marked paid is Jobber invoice status, not cash deposits.</p>
      </details>
      <p className="mt-3 text-xs text-emerald-100/75">{olderJobCount ? "Housecall Pro + Jobber records. Some early history may still be missing." : "Recorded work only. Earlier history may be incomplete."}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href="/hq/business-pulse" className="inline-flex min-h-11 items-center rounded-full bg-[#e9dbb5] px-4 text-sm font-semibold text-[#142522] hover:bg-[#f3e8cb]">Open Numbers <span aria-hidden className="ml-2">→</span></Link>
        {!loading && <p role="status" className={`text-xs ${stale ? "text-amber-200" : "text-emerald-100/70"}`}>
          {mirror && Number.isFinite(Date.parse(mirror)) ? `Jobber updated ${observedAt.format(new Date(mirror))}${stale ? " · may be behind" : ""}.` : "Jobber freshness unavailable."}
        </p>}
      </div>
    </section>
  );
}
