import { z } from "zod";
import type { HistoricalJobberWorkRow, RecordedJobberWork } from "./recorded-jobber-work";

export interface ReviewedHousecallWork extends RecordedJobberWork {
  overlapReviewNeeded: boolean;
}

const timestamp = z.iso.datetime({ offset: true });
const storedHistory = z.array(z.object({
  amountCents: z.number().int().positive(),
  jobCount: z.number().int().positive(),
  firstServiceAt: timestamp,
  overlapFrom: timestamp,
  overlapUntil: timestamp,
  overlapAmountCents: z.number().int().positive().optional(),
})).min(1).max(10).refine((buckets) => buckets.every((bucket) =>
  Date.parse(bucket.overlapFrom) <= Date.parse(bucket.firstServiceAt) &&
  Date.parse(bucket.firstServiceAt) < Date.parse(bucket.overlapUntil),
));

/** Reviewed historical aggregates are provisioned privately, never committed.
 * Hold a bucket if possible overlap appears in the Jobber mirror later. */
export function summarizeReviewedHousecallWork(
  input: string | undefined,
  rows: HistoricalJobberWorkRow[],
): ReviewedHousecallWork | null {
  if (!input) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(input); }
  catch { return null; }
  const history = storedHistory.safeParse(parsed);
  if (!history.success) return null;
  const pricedJobs = rows.flatMap((row) => {
    const at = Date.parse(row.scheduled_start);
    return row.job_total_cents && row.job_total_cents > 0 && Number.isFinite(at)
      ? [{ at, amountCents: row.job_total_cents }]
      : [];
  });
  const result = { amountCents: 0, jobCount: 0, firstServiceAt: history.data[0].firstServiceAt, overlapReviewNeeded: false };
  for (const bucket of history.data) {
    const from = Date.parse(bucket.overlapFrom);
    const until = Date.parse(bucket.overlapUntil);
    if (pricedJobs.some((job) =>
      job.at >= from && job.at < until &&
      (bucket.overlapAmountCents === undefined || bucket.overlapAmountCents === job.amountCents),
    )) {
      result.overlapReviewNeeded = true;
      continue;
    }
    if (result.jobCount === 0 || Date.parse(bucket.firstServiceAt) < Date.parse(result.firstServiceAt)) {
      result.firstServiceAt = bucket.firstServiceAt;
    }
    result.amountCents += bucket.amountCents;
    result.jobCount += bucket.jobCount;
  }
  return result;
}
