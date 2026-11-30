export interface HistoricalJobberWorkRow {
  external_job_id: string;
  scheduled_start: string;
  job_total_cents: number | null;
  job_type: string | null;
  is_complete: boolean | null;
  visit_invoice_status?: string | null;
}

export interface RecordedJobberWork {
  amountCents: number;
  jobCount: number;
  firstServiceAt: string;
}

// First confirmed customer HomeAtlas plan (July 9, 2026 Pacific). Earlier
// internal signings are not launch evidence. Use midnight for a day-level split.
export const CUSTOMER_PLANS_LAUNCHED_AT = "2026-07-09T07:00:00.000Z";

export interface PlanEraWork {
  amountCents: number;
  jobCount: number;
  markedPaidCents: number | null;
}

export interface RecordedPlanEraWork {
  launchedAt: string;
  before: PlanEraWork;
  after: PlanEraWork;
}

interface CompletedJob {
  amountCents: number;
  first: string;
  last: string;
  invoiceStatuses: Set<string>;
}

function completedPricedJobs(rows: HistoricalJobberWorkRow[]): CompletedJob[] {
  const jobs = new Map<string, {
    eligible: boolean;
    prices: Set<number>;
    first: string;
    last: string;
    invoiceStatuses: Set<string>;
  }>();
  for (const row of rows) {
    if (!row.external_job_id || !Number.isFinite(Date.parse(row.scheduled_start))) continue;
    const job = jobs.get(row.external_job_id) ?? {
      eligible: true,
      prices: new Set<number>(),
      first: row.scheduled_start,
      last: row.scheduled_start,
      invoiceStatuses: new Set<string>(),
    };
    job.eligible &&= row.job_type === "ONE_OFF" && row.is_complete === true;
    const amount = Number(row.job_total_cents);
    if (Number.isSafeInteger(amount) && amount > 0) job.prices.add(amount);
    job.invoiceStatuses.add(row.visit_invoice_status?.toLowerCase() || "unknown");
    if (Date.parse(row.scheduled_start) < Date.parse(job.first)) job.first = row.scheduled_start;
    if (Date.parse(row.scheduled_start) > Date.parse(job.last)) job.last = row.scheduled_start;
    jobs.set(row.external_job_id, job);
  }
  const result: CompletedJob[] = [];
  for (const job of jobs.values()) {
    if (!job.eligible || job.prices.size !== 1) continue;
    const amountCents = job.prices.values().next().value;
    if (amountCents !== undefined) result.push({
      amountCents, first: job.first, last: job.last, invoiceStatuses: job.invoiceStatuses,
    });
  }
  return result;
}

/** Count fully completed priced one-off jobs once. A recurring contract total
 * or a partially completed job is not evidence of delivered work at that value.
 */
export function summarizeRecordedJobberHistory(rows: HistoricalJobberWorkRow[]): {
  lifetime: RecordedJobberWork | null;
  planEras: RecordedPlanEraWork | null;
} {
  const jobs = completedPricedJobs(rows);
  if (jobs.length === 0) return { lifetime: null, planEras: null };

  const cutoff = Date.parse(CUSTOMER_PLANS_LAUNCHED_AT);
  const before: PlanEraWork = { amountCents: 0, jobCount: 0, markedPaidCents: 0 };
  const after: PlanEraWork = { ...before };
  let firstServiceAt = jobs[0].first;
  for (const job of jobs) {
    // Count multi-visit jobs once, in the era containing their final service date.
    const era = Date.parse(job.last) < cutoff ? before : after;
    era.amountCents += job.amountCents;
    era.jobCount += 1;
    if (Date.parse(job.first) < Date.parse(firstServiceAt)) firstServiceAt = job.first;

    const statuses = job.invoiceStatuses;
    if (statuses.has("permission_hidden") || statuses.has("unknown")) {
      era.markedPaidCents = null;
    } else if (
      era.markedPaidCents !== null && statuses.has("paid") &&
      [...statuses].every((status) => status === "paid" || status === "none")
    ) {
      era.markedPaidCents += job.amountCents;
    }
  }

  return {
    lifetime: { amountCents: before.amountCents + after.amountCents, jobCount: jobs.length, firstServiceAt },
    planEras: { launchedAt: CUSTOMER_PLANS_LAUNCHED_AT, before, after },
  };
}
