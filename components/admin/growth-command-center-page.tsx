"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";
import { HqFounderNav } from "@/components/admin/hq-founder-nav";
import { AmbientStage } from "@/components/craft/ambient-stage";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import type { GrowthTruthSnapshot } from "@/lib/admin/growth-command-center";
import { useAdminUnlockedState } from "@/lib/admin/use-admin-unlocked-state";

const currency = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
const numberOrNull = (value:string,max:number) => {
  if (value.trim()==="") return null;
  const n = Number(value);
  return Number.isFinite(n) && n>=0 && n<=max ? n : null;
};

function MembershipCalculator() {
  const [snapshot,setSnapshot] = useState<GrowthTruthSnapshot|null>(null);
  const [loading,setLoading] = useState(true);
  const [newMembers,setNewMembers] = useState("");
  const [manualAnnualValue,setManualAnnualValue] = useState<string|null>(null);

  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/admin/growth",{headers:getAdminRequestHeaders(),cache:"no-store",signal:controller.signal})
      .then(async r=>{if(r.ok&&!controller.signal.aborted) setSnapshot(await r.json() as GrowthTruthSnapshot);})
      .catch(()=>{})
      .finally(()=>{if(!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[]);

  const available=snapshot?.source==="supabase";
  const annualValue=manualAnnualValue ?? (available&&snapshot.averageMemberArr ? String(Math.round(snapshot.averageMemberArr)) : "");
  const count=numberOrNull(newMembers,500);
  const ticket=numberOrNull(annualValue,100000);
  const yearlyNewArr=count!==null && Number.isInteger(count) && ticket!==null ? count * 12 * ticket : null;

  return <AmbientStage className="min-h-screen text-foreground">
    <main className="mx-auto max-w-6xl px-4 py-5 pb-24 sm:px-6 sm:py-7">
      <HqFounderNav/>
      <section className="mt-7 max-w-3xl rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-8">
        <Link className="inline-block min-h-10 py-2 text-xs font-semibold text-emerald-200 underline" href="/hq/growth">← Weekly field briefs</Link>
        <h1 className="font-serif text-4xl tracking-tight sm:text-5xl">Membership calculator</h1>
        <p className="mt-3 text-sm leading-relaxed text-emerald-100/80">See how many new plans, at what average value, would add to the recurring book over the next 12 months.</p>
      </section>
      <div className="mt-4 grid max-w-3xl gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-foreground/10 bg-surface-elevated p-5">
          <p className="text-xs font-semibold text-muted">Current active annual value</p>
          <p className="mt-2 font-serif text-3xl">{available?currency.format(snapshot.currentActiveArr):loading?"Loading…":"Unavailable"}</p>
          <p className="mt-1 text-xs text-muted">Qualified memberships. Not cash collected.</p>
          <Link className="mt-3 inline-block text-xs text-accent underline" href="/hq/business-pulse">Open business numbers</Link>
        </div>
        <div className="rounded-2xl border border-foreground/10 bg-surface-elevated p-5">
          <p className="text-xs font-semibold text-muted">Modeled annual value added</p>
          <p className="mt-2 font-serif text-3xl" aria-live="polite">{yearlyNewArr===null?"—":currency.format(yearlyNewArr)}</p>
          <p className="mt-1 text-xs text-muted">Assumes the same monthly pace and excludes cancellations. Not a forecast of cash.</p>
        </div>
      </div>
      <div className="mt-3 grid max-w-3xl gap-3 sm:grid-cols-2">
        <label className="rounded-2xl border border-foreground/10 bg-surface-elevated p-5 text-sm">New memberships / month
          <input type="number" min={0} max={500} step={1} inputMode="numeric" placeholder="Enter a number" value={newMembers} onChange={e=>setNewMembers(e.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-foreground/20 bg-background px-3"/>
        </label>
        <label className="rounded-2xl border border-foreground/10 bg-surface-elevated p-5 text-sm">Average annual value per new plan
          <input type="number" min={0} max={100000} inputMode="decimal" placeholder="Enter dollars" value={annualValue} onChange={e=>setManualAnnualValue(e.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-foreground/20 bg-background px-3"/>
        </label>
      </div>
    </main>
  </AmbientStage>;
}

export function GrowthCommandCenterPage() {
  const [unlocked,setUnlocked]=useAdminUnlockedState();
  if(!unlocked) return <AdminPinGate onUnlock={()=>setUnlocked(true)}/>;
  return <MembershipCalculator/>;
}
