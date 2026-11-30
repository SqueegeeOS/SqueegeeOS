export interface HistoricalJobberWorkRow {
  external_job_id: string;
  scheduled_start: string;
  job_total_cents: number | null;
  job_type: string | null;
  is_complete: boolean | null;
}

export interface RecordedJobberWork {
  amountCents: number;
  jobCount: number;
  firstServiceAt: string;
}

/** Count fully completed priced one-off jobs once. A recurring contract total
 * or a partially completed job is not evidence of delivered work at that value.
 */
export function summarizeRecordedJobberWork(rows: HistoricalJobberWorkRow[]): RecordedJobberWork | null {
  const jobs = new Map<string, { eligible: boolean; prices: Set<number>; first: string }>();
  for (const row of rows) {
    if (!row.external_job_id || !Number.isFinite(Date.parse(row.scheduled_start))) continue;
    const job = jobs.get(row.external_job_id) ?? { eligible:true, prices:new Set<number>(), first:row.scheduled_start };
    job.eligible &&= row.job_type === "ONE_OFF" && row.is_complete === true;
    const amount = Number(row.job_total_cents);
    if (Number.isSafeInteger(amount) && amount > 0) job.prices.add(amount);
    if (Date.parse(row.scheduled_start) < Date.parse(job.first)) job.first = row.scheduled_start;
    jobs.set(row.external_job_id,job);
  }
  let amountCents=0;
  let jobCount=0;
  let firstServiceAt:string|null=null;
  for (const job of jobs.values()) {
    if (!job.eligible || job.prices.size !== 1) continue;
    amountCents += job.prices.values().next().value!;
    jobCount++;
    if (!firstServiceAt || Date.parse(job.first) < Date.parse(firstServiceAt)) firstServiceAt=job.first;
  }
  return firstServiceAt ? {amountCents,jobCount,firstServiceAt} : null;
}
