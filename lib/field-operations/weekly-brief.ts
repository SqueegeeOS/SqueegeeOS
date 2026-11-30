import { formatBusinessCalendarDate, zonedDateTimeToUtc } from "@/lib/admin/company-business-timezone";

export function addBriefDays(date: string, days: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isBriefSunday(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    addBriefDays(date, 0) === date && new Date(date + "T00:00:00Z").getUTCDay() === 0;
}

export function briefWeekFor(instant: Date) {
  const date = formatBusinessCalendarDate(instant);
  return addBriefDays(date, -new Date(date + "T00:00:00Z").getUTCDay());
}

export function briefBounds(week: string) {
  const next = addBriefDays(week, 7);
  return { next, start: zonedDateTimeToUtc(week, 0, 0, 0).toISOString(), end: zonedDateTimeToUtc(next, 0, 0, 0).toISOString() };
}

export interface BriefWork {
  id: string;
  date: string;
  customer: string;
  service: string;
  jobNumber: number | null;
  jobKey: string | null;
  valueCents: number | null;
  invoiceStatus: string | null;
  closeoutId: string | null;
  before: number;
  after: number;
  followUp: boolean;
  tipCents: number | null;
  tipUpdatedAt: string | null;
  technicianTipCents: number | null;
}

export interface BriefSpan {
  job: string | null;
  start: string;
  end: string | null;
}
export interface BriefAdjustment { job: string | null; day: string; minutes: number }

export interface BriefRow extends BriefWork {
  seconds: number;
  ownerEstimated: boolean;
  timeState: "available" | "missing" | "review" | "open" | "overlap";
  valuePerHourCents: number | null;
  baseCents: number | null;
}

export interface BriefHourlyWithTips {
  rateCents: number | null;
  matchedJobs: number;
  matchedSeconds: number;
  includesOwnerEstimate: boolean;
}

export interface WeeklyBrief {
  week: string;
  weekEnd: string;
  firstWeek: string;
  latestWeek: string;
  checkedAt: string;
  jobberObservedAt: string | null;
  tipsAvailable: boolean;
  technicianTipsAvailable: boolean;
  rows: BriefRow[];
  recordedSeconds: number;
  workingDays: number;
  unlinkedSeconds: number;
  fieldJobs: number;
  valuedJobs: number;
  valueCents: number;
  paidStatusCents: number;
  matchedJobs: number;
  matchedSeconds: number;
  valuePerHourCents: number | null;
  baseCents: number | null;
  basePerHourCents: number | null;
  hourlyWithTips: BriefHourlyWithTips;
  tipCents: number;
  pendingTechnicianTipCents: number;
}

type Interval = { start: number; end: number; job: string | null };
function unionSeconds(intervals: Interval[]): number {
  const sorted = [...intervals].sort((a,b) => a.start-b.start);
  let end = -Infinity;
  let ms = 0;
  for (const i of sorted) {
    ms += Math.max(0, i.end - Math.max(end, i.start));
    end = Math.max(end, i.end);
  }
  return Math.round(ms / 1000);
}

export function calculateWeeklyBrief(work: BriefWork[], spans: BriefSpan[], corrections: BriefAdjustment[]) {
  const intervals: Interval[] = [];
  const workedDays = new Set<string>();
  const open = new Set<string | null>();
  const byJob = new Map<string | null, Interval[]>();
  const correctionSeconds = new Map<string | null, number>();
  for (const s of spans) {
    if (!s.end) { open.add(s.job); continue; }
    const start = Date.parse(s.start), end = Date.parse(s.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const i = { start, end, job: s.job };
    intervals.push(i);
    workedDays.add(formatBusinessCalendarDate(new Date(start)));
    const list = byJob.get(s.job) ?? [];
    list.push(i);
    byJob.set(s.job, list);
  }
  for (const correction of corrections) {
    if (correction.minutes <= 0) continue;
    const {job, day, minutes} = correction;
    correctionSeconds.set(job, (correctionSeconds.get(job) ?? 0) + minutes * 60);
    workedDays.add(day);
  }
  const ambiguous = new Set<string | null>();
  const ordered = [...intervals].sort((a,b) => a.start-b.start);
  let active: Interval[] = [];
  for (const i of ordered) {
    active = active.filter(a => a.end > i.start);
    for (const a of active) if (a.job !== i.job) { ambiguous.add(a.job); ambiguous.add(i.job); }
    active.push(i);
  }
  const duplicates = new Map<string, number>();
  for (const w of work) if (w.jobKey) duplicates.set(w.jobKey, (duplicates.get(w.jobKey) ?? 0) + 1);
  const rows: BriefRow[] = work.map(w => {
    const seconds = unionSeconds(byJob.get(w.id) ?? []) + (correctionSeconds.get(w.id) ?? 0);
    const timeState: BriefRow["timeState"] = open.has(w.id) ? "open" : ambiguous.has(w.id) ? "overlap" : !seconds ? "missing" : seconds < 120 ? "review" : "available";
    const valueCents = w.jobKey && (duplicates.get(w.jobKey) ?? 0) > 1 ? null : w.valueCents;
    return {
      ...w, seconds, ownerEstimated: correctionSeconds.has(w.id), timeState, valueCents,
      valuePerHourCents: timeState === "available" && valueCents !== null ? Math.round(valueCents * 3600 / seconds) : null,
      baseCents: w.date >= "2026-11-22" && valueCents !== null ? Math.round(valueCents * .20) : null,
    };
  }).sort((a,b) => a.date.localeCompare(b.date) || (a.jobNumber ?? 0)-(b.jobNumber ?? 0));

  const matched = rows.filter(r => r.valuePerHourCents !== null);
  const matchedSeconds = matched.reduce((s,r) => s+r.seconds,0);
  const baseMatched = matched.filter(r=>r.baseCents!==null);
  const baseSeconds = baseMatched.reduce((s,r)=>s+r.seconds,0);
  // Both compensation and hours must come from the same jobs. An unconfirmed
  // tip is unknown, not zero; only an owner-confirmed zero counts as no tip.
  const tipMatched = baseMatched.filter(r => r.tipCents !== null);
  const tipMatchedSeconds = tipMatched.reduce((s,r) => s+r.seconds,0);
  const tipMatchedPay = tipMatched.reduce((s,r) => s+(r.baseCents ?? 0)+(r.tipCents ?? 0),0);
  const hourlyWithTips: BriefHourlyWithTips = {
    rateCents: tipMatchedSeconds ? Math.round(tipMatchedPay * 3600 / tipMatchedSeconds) : null,
    matchedJobs: tipMatched.length,
    matchedSeconds: tipMatchedSeconds,
    includesOwnerEstimate: tipMatched.some(r => r.ownerEstimated),
  };
  return {
    rows,
    recordedSeconds: unionSeconds(intervals) + [...correctionSeconds.values()].reduce((a,b)=>a+b,0),
    workingDays: workedDays.size,
    unlinkedSeconds: unionSeconds(byJob.get(null) ?? []) + (correctionSeconds.get(null) ?? 0),
    fieldJobs: rows.length,
    valuedJobs: rows.filter(r => r.valueCents !== null).length,
    valueCents: rows.reduce((s,r) => s+(r.valueCents ?? 0),0),
    paidStatusCents: rows.reduce((s,r) => s+(r.invoiceStatus?.toLowerCase() === "paid" ? r.valueCents ?? 0 : 0),0),
    matchedJobs: matched.length,
    matchedSeconds,
    valuePerHourCents: matchedSeconds ? Math.round(matched.reduce((s,r)=>s+(r.valueCents ?? 0),0)*3600/matchedSeconds) : null,
    baseCents: rows.some(r => r.baseCents !== null) ? rows.reduce((s,r)=>s+(r.baseCents ?? 0),0) : null,
    basePerHourCents: baseSeconds ? Math.round(baseMatched.reduce((s,r)=>s+(r.baseCents??0),0)*3600/baseSeconds) : null,
    hourlyWithTips,
    tipCents: rows.reduce((s,r)=>s+(r.tipCents ?? 0),0),
    // A reported amount is pending only if the owner has not confirmed any amount, including $0.
    pendingTechnicianTipCents: rows.reduce((s,r)=>s+(r.tipCents===null ? r.technicianTipCents ?? 0 : 0),0),
  };
}
