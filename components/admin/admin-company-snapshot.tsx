"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import { CUSTOMER_PLANS_LAUNCHED_AT, type PlanEraWork } from "@/lib/admin/recorded-jobber-work";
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

export function AdminCompanySnapshot() {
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
    const timer = window.setInterval(visible, 60_000);
    return () => {
      latest?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);

  const mirror = data?.sources.jobber.lastEventAt;
  const stale = !mirror || !jobberMirrorIsRecent(mirror, new Date());
  const history = data?.recordedJobberWork;
  const eras = data?.recordedPlanEras;
  const launch = new Date(eras?.launchedAt ?? CUSTOMER_PLANS_LAUNCHED_AT);
  const launchDate = sinceDate.format(launch);
  const beforeEnd = sinceDate.format(new Date(launch.getTime() - 1));
  const housecall = data?.reviewedHousecallWork;
  const olderWorkCents = housecall?.amountCents ?? 0;
  const olderJobCount = housecall?.jobCount ?? 0;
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
    <section aria-labelledby="company-snapshot" className="relative isolate overflow-hidden rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-8">
      <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 -z-10 size-96 rounded-full border border-emerald-200/20 shadow-[0_0_0_24px_rgba(110,231,183,.04),0_0_0_52px_rgba(110,231,183,.04),0_0_0_88px_rgba(110,231,183,.025)]"/>
      <p className="text-[10px] font-semibold uppercase tracking-[0.23em] text-[#e9dbb5]">Squeegee OS · Est. 2023</p>
      <h1 id="company-snapshot" className="mt-2 font-serif text-2xl sm:text-3xl">What we’ve built</h1>
      <p className="mt-3 break-words font-serif text-[clamp(2.25rem,12vw,3rem)] leading-none tracking-tight sm:text-7xl lg:text-8xl" aria-live="polite">
        {loading ? "…" : history ? formatCents(history.amountCents + olderWorkCents) : "Unavailable"}
      </p>
      <p className="mt-3 text-sm text-emerald-100/85">
        {history ? `Recorded completed work · ${(history.jobCount + olderJobCount).toLocaleString("en-US")} priced jobs` : "Recorded completed work."}
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <PlanEraCard title="Before service plans" dates={firstDate ? `${firstDate} – ${beforeEnd}` : `Through ${beforeEnd}`} work={before} loading={loading} />
        <PlanEraCard title="Since service plans began" dates={`${launchDate} – present`} work={eras?.after} loading={loading} />
      </div>
      <details className="mt-4 text-xs leading-relaxed text-emerald-100/80">
        <summary className="w-fit cursor-pointer font-medium decoration-emerald-100/60 underline-offset-4 hover:underline">What’s included</summary>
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
