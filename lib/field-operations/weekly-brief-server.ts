import "server-only";
import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { formatBusinessCalendarDate } from "@/lib/admin/company-business-timezone";
import { HOMEATLAS_TECHNICIAN_PREFIX } from "./field-access";
import { TYLER_GERMANY_TECHNICIAN_ID as tech } from "./technician-profile";
import {
  addBriefDays, briefBounds, briefWeekFor, calculateWeeklyBrief, isBriefSunday,
  type BriefAdjustment, type BriefSpan, type BriefWork, type WeeklyBrief,
} from "./weekly-brief";

type Clock = { id: string; assignment_id: string; started_at: string; ended_at: string | null };
type Legacy = { external_visit_id: string | null; started_at: string; ended_at: string | null };
type Manual = Clock & { work_date: string };
type Owner = { id: string; work_date: string; duration_minutes: number; resolved_clock_id: string | null };
type Closeout = { id: string; field_record_id: string; assignment_id: string; visit_date: string; follow_up_needed: boolean };
type Assignment = { id: string; external_visit_id: string; projection_id: string | null; live_client_name: string | null; live_service_title: string | null };
type Projection = { id: string; connection_id: string; external_job_id: string | null; external_visit_id: string; job_number: number | null; job_type: string | null; job_total_cents: number | null; is_complete: boolean; visit_invoice_status: string | null; title: string | null; client_name: string | null };
type Tip = { closeout_id: string; amount_cents: number; updated_at: string };
type TechnicianTip = { closeout_id: string; amount_cents: number };

const CLOCK = "homeatlas_technician_job_clocks";
const MANUAL = "homeatlas_technician_manual_time_entries";
const OWNER = "homeatlas_technician_owner_time_adjustments";
const CLOSEOUT = "homeatlas_technician_job_closeouts";
const ASSIGN = "homeatlas_technician_visit_assignments";
const PROJECTION = "jobber_visit_projections";
const TIPS = "homeatlas_weekly_brief_tips";
const TECHNICIAN_TIPS = "homeatlas_technician_job_tip_reports";
const LEGACY = "technician_job_time_entries";
const legacyIdentity = HOMEATLAS_TECHNICIAN_PREFIX + tech;
const projectionFields = "id,connection_id,external_job_id,external_visit_id,job_number,job_type,job_total_cents,is_complete,visit_invoice_status,title,client_name";

type Result = { data: unknown[] | null; error: unknown };
async function paged<T>(range: (lo: number, hi: number) => PromiseLike<Result>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < 20; i++) {
    const response = await range(i * 200, (i+1)*200-1);
    if (response.error || !response.data) throw new Error("A weekly brief source could not load.");
    out.push(...response.data as T[]);
    if (response.data.length < 200) return out;
  }
  throw new Error("This week's records exceed the report safety limit.");
}
async function batched<T>(ids: string[], load: (ids: string[]) => Promise<T[]>) {
  const unique = [...new Set(ids)];
  const groups: string[][] = [];
  for (let i=0;i<unique.length;i+=40) groups.push(unique.slice(i,i+40));
  return (await Promise.all(groups.map(load))).flat();
}

export async function loadWeeklyBrief(requested: string | null, now = new Date()): Promise<WeeklyBrief | null> {
  const db = createServiceRoleSupabaseClient();
  const latestWeek = addBriefDays(briefWeekFor(now), -7);
  const week = requested ?? latestWeek;
  if (!isBriefSunday(week) || week > latestWeek || week < "2020-01-01") return null;
  const {start,end,next} = briefBounds(week);

  const [techRow, closeouts, native, legacy, manual, owner, observed, earliestManual, earliestOwner, earliestLegacy] = await Promise.all([
    db.from("homeatlas_technicians").select("created_at").eq("id",tech).single(),
    paged<Closeout>((lo,hi) => db.from(CLOSEOUT).select("id,field_record_id,assignment_id,visit_date,follow_up_needed").eq("technician_id",tech).gte("visit_date",week).lt("visit_date",next).order("id").range(lo,hi)),
    paged<Clock>((lo,hi) => db.from(CLOCK).select("id,assignment_id,started_at,ended_at,homeatlas_technician_visit_assignments!inner(technician_id)").eq("homeatlas_technician_visit_assignments.technician_id",tech).gte("started_at",start).lt("started_at",end).order("id").range(lo,hi)),
    paged<Legacy>((lo,hi) => db.from(LEGACY).select("id,external_visit_id,started_at,ended_at").eq("started_by_jobber_user_id",legacyIdentity).gte("started_at",start).lt("started_at",end).order("id").range(lo,hi)),
    paged<Manual>((lo,hi) => db.from(MANUAL).select("id,assignment_id,work_date,started_at,ended_at").eq("technician_id",tech).gte("work_date",week).lt("work_date",next).order("id").range(lo,hi)),
    paged<Owner>((lo,hi) => db.from(OWNER).select("id,work_date,duration_minutes,resolved_clock_id").eq("technician_id",tech).order("id").range(lo,hi)),
    db.from(PROJECTION).select("source_observed_at").not("source_observed_at","is",null).order("source_observed_at",{ascending:false}).limit(1).maybeSingle(),
    db.from(MANUAL).select("work_date").eq("technician_id",tech).order("work_date").limit(1).maybeSingle(),
    db.from(OWNER).select("work_date").eq("technician_id",tech).order("work_date").limit(1).maybeSingle(),
    db.from(LEGACY).select("started_at").eq("started_by_jobber_user_id",legacyIdentity).order("started_at").limit(1).maybeSingle(),
  ]);
  if ([techRow, observed, earliestManual, earliestOwner, earliestLegacy].some(r => r.error) || !techRow.data) throw new Error("Brief coverage could not be verified.");
  const firstDay = [
    formatBusinessCalendarDate(new Date(techRow.data.created_at)),
    earliestManual.data?.work_date, earliestOwner.data?.work_date,
    earliestLegacy.data?.started_at ? formatBusinessCalendarDate(new Date(earliestLegacy.data.started_at)) : null,
  ].filter((x): x is string => typeof x === "string").sort()[0];
  const rosterWeek = briefWeekFor(new Date(firstDay + "T12:00:00Z"));
  const firstWeek = rosterWeek < latestWeek ? rosterWeek : latestWeek;
  if (week < firstWeek) return null;

  const [manualVoids, ownerVoids, ownerClocks, legacyAssignments, photos, tips, technicianTips] = await Promise.all([
    batched(manual.map(m=>m.id), ids => paged<{time_entry_id:string}>((lo,hi) => db.from("homeatlas_technician_manual_time_voids").select("time_entry_id").in("time_entry_id",ids).order("time_entry_id").range(lo,hi))),
    batched(owner.map(m=>m.id), ids => paged<{adjustment_id:string}>((lo,hi) => db.from("homeatlas_technician_owner_time_adjustment_voids").select("adjustment_id").in("adjustment_id",ids).order("adjustment_id").range(lo,hi))),
    batched(owner.filter(o=>o.work_date>=week && o.work_date<next).flatMap(o=>o.resolved_clock_id ? [o.resolved_clock_id] : []), ids => paged<Clock>((lo,hi) => db.from(CLOCK).select("id,assignment_id,started_at,ended_at").in("id",ids).order("id").range(lo,hi))),
    batched(legacy.flatMap(c=>c.external_visit_id ? [c.external_visit_id] : []), ids => paged<Assignment>((lo,hi) => db.from(ASSIGN).select("id,external_visit_id,projection_id,live_client_name,live_service_title").eq("technician_id",tech).in("external_visit_id",ids).order("id").range(lo,hi))),
    batched(closeouts.map(c=>c.field_record_id), ids => paged<{field_record_id:string;capture_type:string}>((lo,hi) => db.from("homeatlas_technician_job_photos").select("id,field_record_id,capture_type").in("field_record_id",ids).order("id").range(lo,hi))),
    batched(closeouts.map(c=>c.id), ids => paged<Tip>((lo,hi) => db.from(TIPS).select("closeout_id,amount_cents,updated_at").in("closeout_id",ids).order("closeout_id").range(lo,hi))).catch(() => null),
    batched(closeouts.map(c=>c.id), ids => paged<TechnicianTip>((lo,hi) => db.from(TECHNICIAN_TIPS).select("closeout_id,amount_cents").in("closeout_id",ids).order("closeout_id").range(lo,hi))).catch(() => null),
  ]);

  const activeManual = manual.filter(m=>!manualVoids.some(v=>v.time_entry_id===m.id));
  const activeOwner = owner.filter(o=>!ownerVoids.some(v=>v.adjustment_id===o.id));
  const resolved = new Set(activeOwner.map(o=>o.resolved_clock_id));
  const activeNative = native.filter(c=>!resolved.has(c.id));
  const auditClock = new Map([...native,...ownerClocks].map(c=>[c.id,c]));
  const spans: BriefSpan[] = [
    ...activeNative.map(c=>({job:c.assignment_id,start:c.started_at,end:c.ended_at})),
    ...activeManual.map(c=>({job:c.assignment_id,start:c.started_at,end:c.ended_at})),
    ...legacy.flatMap(c=>{
      const candidates = legacyAssignments.filter(a=>c.external_visit_id && a.external_visit_id===c.external_visit_id);
      const job = candidates.length===1 ? candidates[0].id : null;
      // Do not count the legacy copy of a native interval (including resolved clocks).
      if (native.some(n=>n.assignment_id===job && Date.parse(n.started_at)===Date.parse(c.started_at) && (n.ended_at===null) === (c.ended_at===null) &&
        (n.ended_at===null || Date.parse(n.ended_at)===Date.parse(c.ended_at!)))) return [];
      return [{job,start:c.started_at,end:c.ended_at}];
    }),
  ];
  const adjustments: BriefAdjustment[] = activeOwner.filter(o=>o.work_date>=week && o.work_date<next).map(o=>({
    job:o.resolved_clock_id ? auditClock.get(o.resolved_clock_id)?.assignment_id ?? null : null,
    day:o.work_date, minutes:o.duration_minutes,
  }));

  const workDates = new Map<string,string>();
  for (const s of spans) {
    if (!s.job) continue;
    const date = formatBusinessCalendarDate(new Date(s.start));
    if (!workDates.has(s.job) || date < workDates.get(s.job)!) workDates.set(s.job,date);
  }
  for (const a of adjustments) if (a.job) workDates.set(a.job,a.day);
  for (const c of closeouts) workDates.set(c.assignment_id,c.visit_date);
  const assignments = await batched([...workDates.keys()], ids => paged<Assignment>((lo,hi) => db.from(ASSIGN).select("id,external_visit_id,projection_id,live_client_name,live_service_title").eq("technician_id",tech).in("id",ids).order("id").range(lo,hi)));
  const projections = await batched(assignments.flatMap(a=>a.projection_id ? [a.projection_id] : []), ids => paged<Projection>((lo,hi) => db.from(PROJECTION).select(projectionFields).in("id",ids).order("id").range(lo,hi)));
  const siblings = await batched(projections.flatMap(p=>p.external_job_id ? [p.external_job_id] : []), ids => paged<Pick<Projection,"connection_id"|"external_job_id"|"external_visit_id">>((lo,hi) =>
    db.from(PROJECTION).select("id,connection_id,external_job_id,external_visit_id").in("external_job_id",ids).order("id").range(lo,hi)));
  const work: BriefWork[] = assignments.map(a=>{
    const p = projections.find(p=>p.id===a.projection_id);
    const c = closeouts.filter(c=>c.assignment_id===a.id).sort((a,b)=>b.visit_date.localeCompare(a.visit_date))[0];
    const tip = tips?.find(t=>t.closeout_id===c?.id);
    const technicianTip = technicianTips?.find(t=>t.closeout_id===c?.id);
    const proof = photos.filter(x=>x.field_record_id===c?.field_record_id);
    const key = p?.external_job_id ? p.connection_id + ":" + p.external_job_id : null;
    // A whole-job total isn't an invoice line or a per-visit value.
    const single = p && key && p.job_type==="ONE_OFF" &&
      new Set(siblings.filter(s=>s.connection_id===p.connection_id && s.external_job_id===p.external_job_id).map(x=>x.external_visit_id)).size===1;
    const customer = p?.client_name ?? a.live_client_name ?? "Customer not linked";
    const title = p?.title ?? a.live_service_title ?? "Service not linked";
    return {
      id:a.id, date:workDates.get(a.id)!, customer, service:title.startsWith(customer+" - ") ? title.slice(customer.length+3) : title,
      jobNumber:p?.job_number ?? null, jobKey:key, valueCents:(c || p?.is_complete) && single ? p.job_total_cents : null,
      invoiceStatus:p?.visit_invoice_status ?? null, closeoutId:c?.id ?? null,
      before:proof.filter(x=>x.capture_type==="before").length, after:proof.filter(x=>x.capture_type==="after").length,
      followUp:c?.follow_up_needed ?? false, tipCents:tip?.amount_cents ?? null,tipUpdatedAt:tip?.updated_at ?? null,
      technicianTipCents:technicianTip?.amount_cents ?? null,
    };
  });
  return {
    week, weekEnd:addBriefDays(week,6), firstWeek, latestWeek, checkedAt:now.toISOString(),
    jobberObservedAt:observed.data?.source_observed_at ?? null, tipsAvailable:tips!==null, technicianTipsAvailable:technicianTips!==null,
    ...calculateWeeklyBrief(work,spans,adjustments),
  };
}

export async function saveBriefTip(closeoutId: string, amountCents: number) {
  const db = createServiceRoleSupabaseClient();
  const match = await db.from(CLOSEOUT).select("id").eq("id",closeoutId).eq("technician_id",tech).maybeSingle();
  if (match.error) throw new Error("Closeout lookup failed.");
  if (!match.data) return false;
  const result = await db.from(TIPS).upsert({
    closeout_id:closeoutId, amount_cents:amountCents, source:"owner_hq", source_reference:null, updated_at:new Date().toISOString(),
  },{onConflict:"closeout_id"});
  if (result.error) throw new Error("Tip could not be saved.");
  return true;
}
