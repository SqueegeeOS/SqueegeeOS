"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import {
  jobberMirrorIsRecent,
  type BusinessPulseSnapshot,
} from "@/lib/admin/business-pulse";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
});
const observedAt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const sinceDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "long", day: "numeric", year: "numeric",
});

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
  return (
    <section aria-labelledby="company-snapshot" className="relative isolate overflow-hidden rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-8">
      <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 -z-10 size-96 rounded-full border border-emerald-200/20 shadow-[0_0_0_24px_rgba(110,231,183,.04),0_0_0_52px_rgba(110,231,183,.04),0_0_0_88px_rgba(110,231,183,.025)]"/>
      <p className="text-[10px] font-semibold uppercase tracking-[0.23em] text-emerald-200">SqueegeeKing · Recorded lifetime</p>
      <h1 id="company-snapshot" className="mt-2 font-serif text-2xl sm:text-3xl">What we’ve built</h1>
      <p className="mt-3 break-words font-serif text-5xl leading-none tracking-tight sm:text-7xl lg:text-8xl" aria-live="polite">
        {loading ? "…" : history ? dollars.format(history.amountCents/100) : "Unavailable"}
      </p>
      <p className="mt-3 text-sm text-emerald-100/85">
        {history ? `Completed work across ${history.jobCount.toLocaleString("en-US")} priced jobs since ${sinceDate.format(new Date(history.firstServiceAt))}.` : "Completed work recorded in Jobber."}
      </p>
      <p className="mt-2 max-w-md text-xs leading-relaxed text-emerald-100/75">Counts fully completed one-time jobs in Jobber. Does not include older manual records, ongoing plans, or cash deposits.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href="/hq/business-pulse" className="inline-flex min-h-11 items-center rounded-full bg-[#e9dbb5] px-4 text-sm font-semibold text-[#142522] hover:bg-[#f3e8cb]">Open Numbers <span aria-hidden className="ml-2">→</span></Link>
        {!loading && <p role="status" className={`text-xs ${stale ? "text-amber-200" : "text-emerald-100/70"}`}>
          {mirror && Number.isFinite(Date.parse(mirror)) ? `Jobber updated ${observedAt.format(new Date(mirror))}${stale ? " · may be behind" : ""}.` : "Jobber freshness unavailable."}
        </p>}
      </div>
    </section>
  );
}
