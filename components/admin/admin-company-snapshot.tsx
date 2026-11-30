"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import {
  jobberMirrorIsRecent,
  type BusinessPulseSnapshot,
} from "@/lib/admin/business-pulse";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 2,
});
const observedAt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const money = (cents: number | null) => cents === null ? "Unavailable" : dollars.format(cents / 100);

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
  const metrics = [
    {label:"Jobber work completed", value:data?.coverage.jobberWork ? data.metrics.completedWorkValueCents : null,
      detail:data?.coverage.jobberWork ? `${data.metrics.jobsCompleted} unique jobs in the service month` : "Jobber work data unavailable"},
    {label:"Jobber work marked paid", value:data?.coverage.jobberPaid ? data.metrics.paidWorkValueCents : null,
      detail:"Invoice status by service month, not cash deposited"},
    {label:"Active annual plan value", value:data?.coverage.membershipArr ? data.metrics.activeArrCents : null,
      detail:data?.coverage.membershipArr ? `${data.metrics.activeMembers} active plans · not collections` : "Membership data unavailable"},
  ];
  return (
    <section aria-labelledby="company-snapshot" className="rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-7">
      <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-200">HomeAtlas HQ · Overview</p>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="company-snapshot" className="font-serif text-3xl">Company snapshot</h2>
        <Link href="/hq/business-pulse" className="text-sm text-emerald-200 underline">Open Numbers</Link>
      </div>
      <p className="mt-2 text-xs text-emerald-100/75">This month in Pacific time. Annual plan value is the current run rate. Manual records below are not included.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {metrics.map(metric=><article key={metric.label} className="rounded-2xl border border-emerald-200/15 bg-black/15 p-4">
          <p className="text-xs text-emerald-100/80">{metric.label}</p>
          <p className="mt-2 font-serif text-2xl">{loading ? "Loading…" : money(metric.value)}</p>
          <p className="mt-1 text-xs text-emerald-100/70">{metric.detail}</p>
        </article>)}
      </div>
      {!loading && <p role="status" className={`mt-4 text-xs ${stale ? "text-amber-200" : "text-emerald-100/70"}`}>
        {mirror && Number.isFinite(Date.parse(mirror)) ? `Jobber records observed ${observedAt.format(new Date(mirror))}${stale ? " · may be behind" : ""}.` : "Jobber freshness unavailable."}
      </p>}
    </section>
  );
}
