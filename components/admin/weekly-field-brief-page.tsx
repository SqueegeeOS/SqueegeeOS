"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";
import { HqFounderNav } from "@/components/admin/hq-founder-nav";
import { SavedWeeklyBriefs } from "@/components/admin/saved-weekly-briefs";
import { AmbientStage } from "@/components/craft/ambient-stage";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import { useAdminUnlockedState } from "@/lib/admin/use-admin-unlocked-state";
import { COMPANY_BUSINESS_TIMEZONE } from "@/lib/admin/company-business-timezone";
import { addBriefDays, type BriefRow, type WeeklyBrief } from "@/lib/field-operations/weekly-brief";

const dollars = new Intl.NumberFormat("en-US", {style:"currency",currency:"USD",minimumFractionDigits:0,maximumFractionDigits:2});
const day = new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const stamped = new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:COMPANY_BUSINESS_TIMEZONE,timeZoneName:"short"});
const money = (v:number|null) => v===null ? "—" : dollars.format(v/100);
const shortDay = (value:string) => day.format(new Date(value+"T00:00:00Z"));
const duration = (seconds:number) => {
  const h=Math.floor(seconds/3600), m=Math.floor((seconds%3600)/60);
  return h ? `${h}h ${m}m` : m ? `${m}m${seconds%60 ? ` ${seconds%60}s` : ""}` : `${seconds}s`;
};
const timeLabel = {available:"",missing:"No closed time",review:"Short punch · review",open:"Open punch · review",overlap:"Overlapping time · review"};

function Metric({label,value,note,className=""}: {label:string;value:string;note:string;className?:string}) {
  return <article className={`min-w-0 rounded-2xl border border-foreground/10 bg-surface-elevated p-4 sm:p-5 ${className}`}>
    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">{label}</p>
    <p className="mt-2 break-words font-serif text-2xl tracking-tight text-foreground sm:text-4xl">{value}</p>
    <p className="mt-1 text-xs leading-relaxed text-muted">{note}</p>
  </article>;
}

function HourlyWithTipsMetric({report}: {report:WeeklyBrief}) {
  const {rateCents, matchedJobs, matchedSeconds, includesOwnerEstimate}=report.hourlyWithTips;
  const available=report.tipsAvailable && rateCents!==null;
  const note=!report.tipsAvailable
    ? "Owner-confirmed tips couldn’t load."
    : !available
      ? "No jobs match reliable time, modeled base and a confirmed tip (including $0)."
      : `${matchedJobs} of ${report.fieldJobs} jobs · ${duration(matchedSeconds)}${includesOwnerEstimate?" · includes owner-estimated time":""}. 20% base + owner-confirmed tips. Not payroll.`;
  return <Metric label="Tyler hourly incl. tips" value={available?`${money(rateCents)}/hr`:"—"} note={note} className="col-span-2 lg:col-span-1"/>;
}

function TipEditor({row,onSaved}: {row:BriefRow;onSaved:()=>void}) {
  const [editing,setEditing] = useState(false);
  const [input,setInput] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  if (!row.closeoutId) return <span className="text-muted">{money(row.tipCents)}</span>;
  if (!editing) {
    const suggested = row.tipCents ?? row.technicianTipCents;
    return (
      <button
        type="button"
        aria-label={`Edit tip for ${row.customer}`}
        className="min-h-10 rounded-lg border border-foreground/10 px-2 text-sm text-accent hover:border-accent/50"
        onClick={()=>{setInput(suggested===null?"":(suggested/100).toFixed(2));setError("");setEditing(true);}}
      >
        {row.tipCents!==null ? money(row.tipCents) : row.technicianTipCents!==null ? "Confirm tip" : "Add tip"}
      </button>
    );
  }

  return <form className="flex max-w-[14rem] flex-wrap items-center gap-1.5" onSubmit={async e=>{
    e.preventDefault();
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(input.trim()) || Number(input)>10000) {setError("Use a dollar amount from 0 to 10,000.");return;}
    setBusy(true);setError("");
    try {
      const response=await fetch("/api/admin/weekly-brief",{method:"PATCH",headers:getAdminRequestHeaders(),body:JSON.stringify({closeoutId:row.closeoutId,amountCents:Math.round(Number(input)*100)})});
      if (!response.ok) throw new Error("Not saved. Refresh HQ and try again.");
      setEditing(false);onSaved();
    } catch(e) {setError(e instanceof Error ? e.message : "Couldn’t save this tip.");}
    finally {setBusy(false);}
  }}>
    <input aria-label={`Total tip received from ${row.customer} in dollars`} inputMode="decimal" placeholder="0.00" className="min-h-10 w-20 rounded-lg border border-foreground/20 bg-background px-2 text-sm" value={input} onChange={e=>setInput(e.target.value)} disabled={busy}/>
    <button className="min-h-10 rounded-lg bg-accent px-2 text-xs font-semibold text-background disabled:opacity-50" disabled={busy}>{busy?"Saving…":"Save"}</button>
    <button type="button" className="min-h-10 px-1 text-xs text-muted" onClick={()=>setEditing(false)} disabled={busy}>Cancel</button>
    {error && <p role="alert" className="basis-full text-xs text-warning">{error}</p>}
  </form>;
}

export function WeeklyFieldBriefPage() {
  const [unlocked,setUnlocked]=useAdminUnlockedState();
  const [week,setWeek]=useState<string|null>(null);
  const [data,setData]=useState<WeeklyBrief|null>(null);
  const [revision,setRevision]=useState(0);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const refresh=useCallback(()=>setRevision(v=>v+1),[]);
  useEffect(()=>{
    if (!unlocked) return;
    const abort=new AbortController();
    const timer=window.setTimeout(async ()=>{
      setLoading(true);setError("");
      try {
        const response=await fetch("/api/admin/weekly-brief"+(week ? "?week="+encodeURIComponent(week):""),{headers:getAdminRequestHeaders(),cache:"no-store",signal:abort.signal});
        const result=await response.json();
        if (!response.ok) throw new Error(result.error ?? "Couldn’t load the weekly brief.");
        if (!abort.signal.aborted) setData(result as WeeklyBrief);
      } catch(e) {
        if (!abort.signal.aborted) setError(e instanceof Error ? e.message:"Couldn’t load the weekly brief.");
      } finally {if (!abort.signal.aborted) setLoading(false);}
    },0);
    return ()=>{window.clearTimeout(timer);abort.abort();};
  },[unlocked,week,revision]);
  useEffect(()=>{
    if (!unlocked) return;
    const whenVisible=()=>{if (document.visibilityState==="visible") refresh();};
    document.addEventListener("visibilitychange",whenVisible);
    const interval=window.setInterval(whenVisible,60_000);
    return ()=>{document.removeEventListener("visibilitychange",whenVisible);window.clearInterval(interval);};
  },[unlocked,refresh]);

  if (!unlocked) return <AdminPinGate onUnlock={()=>setUnlocked(true)}/>;
  const report=data && (!week || data.week===week) ? data : null;
  const options:string[]=[];
  if (data) for (let w=data.latestWeek;w>=data.firstWeek;w=addBriefDays(w,-7)) options.push(w);
  const mirrorStale=report?.jobberObservedAt ? Date.parse(report.checkedAt)-Date.parse(report.jobberObservedAt)>30*60*1000 : true;

  return <AmbientStage className="min-h-screen text-foreground">
    <main className="mx-auto max-w-6xl px-4 py-5 pb-24 sm:px-6 sm:py-7">
      <HqFounderNav/>
      <header className="relative mt-7 overflow-hidden rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-9">
        <div aria-hidden className="pointer-events-none absolute -right-12 -top-24 size-80 rounded-full border border-emerald-300/20 shadow-[0_0_0_24px_rgba(110,231,183,.04),0_0_0_52px_rgba(110,231,183,.04),0_0_0_88px_rgba(110,231,183,.025)]"/>
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.25em] text-emerald-200">HomeAtlas HQ · Growth</p>
            <h1 className="mt-3 font-serif text-4xl leading-none tracking-tight sm:text-6xl">Field Operations</h1>
            <p className="mt-3 text-sm text-emerald-100/80">Tyler Germany · Weekly leadership brief</p>
          </div>
          <button type="button" onClick={refresh} disabled={loading} className="min-h-11 rounded-full border border-emerald-200/35 px-4 text-xs font-semibold text-emerald-100 disabled:opacity-50">{loading?"Refreshing…":"Refresh brief"}</button>
        </div>
      </header>
      <Link href="/hq/marketing" className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-emerald-400/20 bg-surface-elevated p-4 text-foreground"><span><strong className="block text-sm">Marketing Studio</strong><span className="text-xs text-muted">Real job media · private content drafts · owner review</span></span><span aria-hidden className="text-accent">→</span></Link>
      <SavedWeeklyBriefs revision={revision}/>
      <section aria-label="Report week" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-foreground/10 bg-surface-elevated px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="brief-week" className="text-xs font-semibold text-muted">Week ending</label>
          <select id="brief-week" value={week??data?.week??""} disabled={!data} onChange={e=>setWeek(e.target.value)} className="min-h-11 rounded-xl border border-foreground/15 bg-background px-3 text-sm">
            {!data && <option value="">Loading weeks…</option>}
            {options.map(w=><option key={w} value={w}>{shortDay(addBriefDays(w,6))}, {addBriefDays(w,6).slice(0,4)}{w===data?.latestWeek?" · Latest":""}</option>)}
          </select>
          {data && week && week!==data.latestWeek && <button className="min-h-11 px-2 text-xs font-semibold text-accent" onClick={()=>setWeek(null)}>Latest</button>}
        </div>
        <p className="text-xs text-muted">Sunday–Saturday · Pacific time</p>
      </section>
      {error && <p role="alert" className="mt-4 rounded-2xl border border-warning/25 bg-warning/10 p-4 text-sm text-warning">{error}{report?" Showing the previous successful read.":""}</p>}
      {!report && !error && <p role="status" className="mt-5 text-sm text-muted">Loading the week’s clocks, closeouts and Jobber records…</p>}
      {report && <>
        <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-2xl sm:text-3xl">{shortDay(report.week)} – {shortDay(report.weekEnd)}</h2>
          <p className="text-xs text-muted">Brief checked {stamped.format(new Date(report.checkedAt))}</p>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Metric label="Jobs with field evidence" value={String(report.fieldJobs)} note={`${report.workingDays} recorded work day${report.workingDays===1?"":"s"}`}/>
          <Metric label="Recorded time" value={duration(report.recordedSeconds)} note="Closed punches and active corrections"/>
          <Metric label="Known job value" value={report.valuedJobs?money(report.valueCents):"—"} note={`${report.valuedJobs} of ${report.fieldJobs} jobs priced · not cash`}/>
          <Metric label="Value / hour" value={money(report.valuePerHourCents)} note={`${report.matchedJobs} matched job${report.matchedJobs===1?"":"s"} · ${duration(report.matchedSeconds)}${report.rows.some(r=>r.ownerEstimated&&r.valuePerHourCents!==null)?" · includes owner estimate":""}`}/>
          <HourlyWithTipsMetric report={report}/>
        </div>
        <section className="mt-5 rounded-[1.5rem] border border-foreground/10 bg-surface-elevated p-4 sm:p-6" aria-label="Job economics">
          <h3 className="font-serif text-2xl">Job economics</h3>
          {report.unlinkedSeconds>0 && <p className="mt-2 text-xs text-warning">{duration(report.unlinkedSeconds)} recorded without a matched job. Included in recorded time, not hourly rates.</p>}
          {!report.rows.length && <p className="mt-3 text-sm text-muted">No job-linked field evidence was recorded for this week. This does not confirm no work took place.</p>}
          <div className="mt-4 space-y-2">
            {report.rows.map(row=><article key={row.id} className="grid min-w-0 gap-x-4 gap-y-3 rounded-xl border border-foreground/10 bg-background/40 p-3 sm:grid-cols-[minmax(0,2.5fr)_1fr_1fr_1fr_1fr_1.5fr] sm:items-start">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-accent">{shortDay(row.date)} {row.jobNumber!==null && `· #${row.jobNumber}`}</p>
                <p className="mt-1 break-words text-sm font-semibold">{row.customer}</p>
                <p className="break-words text-xs text-muted">{row.service}</p>
                {!!(row.before+row.after) && <Link className="mt-1 inline-block text-xs text-accent underline" href="/hq/technician-history">{row.before} before · {row.after} after</Link>}
                {row.followUp && <p className="mt-1 text-xs text-warning">Follow-up flagged</p>}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:contents">
                <div><p className="text-[10px] uppercase text-muted">Time</p><p className="text-sm">{row.seconds?duration(row.seconds):"—"}</p>{row.ownerEstimated&&<p className="text-xs text-muted">Owner estimate</p>}{row.timeState!=="available"&&<p className="text-xs text-warning">{timeLabel[row.timeState]}</p>}</div>
                <div><p className="text-[10px] uppercase text-muted">Job value</p><p className="text-sm">{money(row.valueCents)}</p><p className="break-words text-xs capitalize text-muted">{row.invoiceStatus?.toLowerCase()==="none"?"No linked invoice":row.invoiceStatus?.replaceAll("_"," ")??"Invoice unknown"}</p></div>
                <div><p className="text-[10px] uppercase text-muted">Value / hr</p><p className="text-sm">{money(row.valuePerHourCents)}</p></div>
                <div><p className="text-[10px] uppercase text-muted">Base est.</p><p className="text-sm">{money(row.baseCents)}</p></div>
              </div>
              <div>
                <p className="mb-1 text-[10px] uppercase text-muted">Tip received</p>
                {report.tipsAvailable ? <TipEditor key={row.closeoutId??row.id} row={row} onSaved={refresh}/> : <p className="text-xs text-warning">Owner confirmation unavailable</p>}
                {row.technicianTipCents!==null && row.technicianTipCents!==row.tipCents && (
                  <p className="mt-1 text-xs text-muted">
                    Tyler reported {money(row.technicianTipCents)}{!report.tipsAvailable ? "" : row.tipCents===null ? " · not confirmed" : " · owner amount used"}
                  </p>
                )}
              </div>
            </article>)}
          </div>
        </section>
        <section aria-label="Pay and collection notes" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Marked paid" value={report.valuedJobs?money(report.paidStatusCents):"—"} note="Jobber invoice status on priced jobs, not bank-confirmed receipts"/>
          <Metric label="Estimated base" value={money(report.baseCents)} note={report.basePerHourCents===null ? "20% on priced jobs from Nov 22, 2026. Not payroll." : `${money(report.basePerHourCents)}/hr on priced jobs with reliable time. Not payroll; double pay isn’t assumed.`}/>
          <Metric label="Owner-confirmed tips" value={report.tipsAvailable?money(report.tipCents):"—"} note="Separate from job value and base pay."/>
          <Metric label="Tyler-reported tips" value={report.tipsAvailable && report.technicianTipsAvailable ? money(report.pendingTechnicianTipCents) : "—"} note="Still awaiting owner confirmation. Confirmed jobs are not counted here."/>
        </section>
        <p className={`mt-4 text-xs ${mirrorStale?"text-warning":"text-muted"}`}>Jobber mirror {report.jobberObservedAt?stamped.format(new Date(report.jobberObservedAt)):"timestamp unavailable"}{mirrorStale?" · payment and job values may be behind":""}. Values are omitted when visit pricing can’t be separated safely.</p>
      </>}
      <nav aria-label="More HQ views" className="mt-5 flex flex-wrap gap-4 text-sm text-accent">
        <Link className="underline" href="/hq/growth/planning">Membership calculator</Link>
        <Link className="underline" href="/hq/business-pulse">Business numbers</Link>
        <Link className="underline" href="/hq/technician-history">Job & photo evidence</Link>
      </nav>
    </main>
  </AmbientStage>;
}
