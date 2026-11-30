import type { HistoricalJobberWorkRow, RecordedJobberWork } from "./recorded-jobber-work";

export interface ReviewedHousecallWork extends RecordedJobberWork {
  overlapReviewNeeded: boolean;
}

const pacificDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" });

// Aggregates from the owner's November 30, 2026 Housecall Pro Jobs export.
// Only completed, priced jobs are included. Never store customer data here.
// As the two platforms may later receive imports, hold a legacy bucket back
// if Jobber starts to show a plausible overlapping priced job.
export function summarizeReviewedHousecallWork(rows: HistoricalJobberWorkRow[]): ReviewedHousecallWork {
  const pricedJobberRows = rows.filter((row) => row.job_total_cents && row.job_total_cents > 0);
  const housecall2023Overlap = pricedJobberRows.some((row) =>
    row.scheduled_start >= "2023-01-01" && row.scheduled_start < "2024-01-02" &&
    Number.isFinite(Date.parse(row.scheduled_start)) &&
    pacificDay.format(new Date(row.scheduled_start)).startsWith("2023-"),
  );
  const januaryVisitOverlap = pricedJobberRows.some((row) =>
    row.job_total_cents === 40_000 && row.scheduled_start >= "2025-12-31" &&
    row.scheduled_start < "2026-01-16",
  );
  return {
    amountCents: (housecall2023Overlap ? 0 : 1_376_291) + (januaryVisitOverlap ? 0 : 40_000),
    jobCount: (housecall2023Overlap ? 0 : 43) + (januaryVisitOverlap ? 0 : 1),
    firstServiceAt: housecall2023Overlap ? "2026-01-07T18:00:00Z" : "2023-05-08T19:00:00Z",
    overlapReviewNeeded: housecall2023Overlap || januaryVisitOverlap,
  };
}
