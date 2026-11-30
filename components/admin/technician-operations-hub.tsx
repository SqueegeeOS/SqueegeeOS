"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";
import { HqFounderNav } from "@/components/admin/hq-founder-nav";
import { AmbientStage } from "@/components/craft/ambient-stage";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import { useAdminUnlockedState } from "@/lib/admin/use-admin-unlocked-state";
import {
  TYLER_GERMANY_TECHNICIAN_ID,
  type TechnicianOperationalProfile,
} from "@/lib/field-operations/technician-profile";

function hours(minutes: number): string {
  const value = minutes / 60;
  return `${value.toFixed(value >= 10 ? 1 : 2)}h`;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-foreground/10 bg-foreground/[0.035] p-4 sm:p-5">
      <p className="text-[9px] uppercase tracking-[0.18em] text-muted">{label}</p>
      <p className="mt-2 font-serif text-3xl font-light text-foreground">{value}</p>
      <p className="mt-2 text-xs leading-relaxed text-muted">{detail}</p>
    </article>
  );
}

export function TechnicianOperationsHub() {
  const [unlocked, setUnlocked] = useAdminUnlockedState();
  const [profile, setProfile] = useState<TechnicianOperationalProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!unlocked) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/technicians/${TYLER_GERMANY_TECHNICIAN_ID}/profile`,
        { headers: getAdminRequestHeaders(), cache: "no-store" },
      );
      const body = (await response.json().catch(() => null)) as
        | { profile?: TechnicianOperationalProfile; error?: string }
        | null;
      if (!response.ok || !body?.profile) {
        throw new Error(body?.error ?? "Today’s technician activity is unavailable.");
      }
      setProfile(body.profile);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Today’s technician activity is unavailable.",
      );
    } finally {
      setLoading(false);
    }
  }, [unlocked]);

  useEffect(() => {
    if (!unlocked) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, unlocked]);

  if (!unlocked) return <AdminPinGate onUnlock={() => setUnlocked(true)} />;

  const activity = !error ? profile?.activity : null;
  const sourceWarnings = activity ? profile?.warnings ?? [] : [];
  const assignmentsAvailable = !sourceWarnings.some(warning=>warning.startsWith("Assignments data"));
  const closeoutsAvailable = !sourceWarnings.some(warning=>warning.startsWith("Closeouts data"));
  const timeAvailable = !sourceWarnings.some(warning=>/^(Legacy job clock|Native job clock|Owner-entered time|Owner time adjustments|Owner adjustment reversals) /.test(warning));
  const partialActivity = !assignmentsAvailable || !closeoutsAvailable || !timeAvailable;
  const activityLinks = [
    { label:"Tyler’s profile", description:"Job time, activity and access", href:`/hq/technicians/${TYLER_GERMANY_TECHNICIAN_ID}` },
    { label:"Weekly field briefs", description:"Jobs, time, job value and tips", href:"/hq/growth" },
    { label:"Job & photo history", description:"Open job evidence and before/after photos", href:"/hq/technician-history" },
    { label:"Field access", description:"Manage technician sign-in and permissions", href:"/hq/technicians/access" },
  ];
  return (
    <AmbientStage className="min-h-screen text-foreground">
      <main className="mx-auto max-w-6xl px-4 py-5 pb-24 sm:px-6 sm:py-7">
        <HqFounderNav />
        <header className="relative mt-7 overflow-hidden rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-9">
          <div aria-hidden className="pointer-events-none absolute -right-12 -top-24 size-80 rounded-full border border-emerald-300/20 shadow-[0_0_0_24px_rgba(110,231,183,.04),0_0_0_52px_rgba(110,231,183,.04)]"/>
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.25em] text-emerald-200">HomeAtlas HQ · Team</p>
              <h1 className="mt-3 font-serif text-4xl tracking-tight sm:text-6xl">Tyler Germany</h1>
              <p className="mt-2 text-sm text-emerald-100/80">Lead technician · Today’s work and records</p>
            </div>
            <button type="button" onClick={()=>void load()} disabled={loading} className="min-h-11 rounded-full border border-emerald-200/35 px-4 text-xs font-semibold text-emerald-100 disabled:opacity-50">
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </header>
        {error && <p role="alert" className="mt-4 rounded-2xl border border-warning/25 bg-warning/10 p-4 text-sm text-warning">{error}</p>}
        {partialActivity && <p role="status" className="mt-4 text-sm text-warning">Some activity is unavailable. Missing values are shown as dashes.</p>}
        <section aria-label="Today’s field activity" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="Assigned today" value={activity&&assignmentsAvailable?String(activity.todayAssignments):"—"} detail="Today’s route in Pacific time"/>
          <Metric label="Closeouts saved" value={activity&&closeoutsAvailable?String(activity.todayCloseouts):"—"} detail="Job closeouts recorded today"/>
          <Metric label="Time recorded" value={activity&&timeAvailable?hours(activity.todayRecordedMinutes):"—"} detail="Closed clocks and owner-entered time"/>
          <Metric label="Pending Jobber sync" value={activity&&assignmentsAvailable?String(activity.pendingSyncJobs):"—"} detail="Same-day jobs not yet matched"/>
        </section>
        <section aria-label="Technician tools" className="mt-5 grid gap-3 sm:grid-cols-2">
          {activityLinks.map(link=><Link key={link.href} href={link.href} className="rounded-2xl border border-foreground/10 bg-surface-elevated p-4 transition hover:border-accent/40 sm:p-5">
            <p className="text-sm font-semibold text-accent">{link.label} <span aria-hidden>→</span></p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{link.description}</p>
          </Link>)}
        </section>
      </main>
    </AmbientStage>
  );
}
