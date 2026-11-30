import { describe, expect, it } from "vitest";
import { summarizeReviewedHousecallWork } from "./reviewed-housecall-work";
import type { HistoricalJobberWorkRow } from "./recorded-jobber-work";

function job(scheduled_start: string, job_total_cents: number): HistoricalJobberWorkRow {
  return { external_job_id: "job", scheduled_start, job_total_cents, job_type: "ONE_OFF", is_complete: true };
}

describe("reviewed Housecall Pro history", () => {
  it("adds only the audited, non-overlapping completed buckets", () => {
    const result = summarizeReviewedHousecallWork([
      job("2024-06-24T17:00:00Z", 40_000), job("2026-01-07T18:00:00Z", 30_000),
    ]);
    expect(result).toEqual({
      amountCents: 1_416_291, jobCount: 44, firstServiceAt: "2023-05-08T19:00:00Z", overlapReviewNeeded: false,
    });
    expect(16_458_090 + result.amountCents).toBe(17_874_381);
  });

  it("holds back possible imports rather than counting the same work twice", () => {
    const jan = job("2026-01-07T18:00:00Z", 40_000);
    const dec = job("2024-01-01T04:00:00Z", 22_000);
    expect(summarizeReviewedHousecallWork([jan])).toMatchObject({ jobCount: 43, amountCents: 1_376_291, overlapReviewNeeded: true });
    expect(summarizeReviewedHousecallWork([dec])).toMatchObject({ jobCount: 1, amountCents: 40_000, overlapReviewNeeded: true });
    expect(summarizeReviewedHousecallWork([jan, dec])).toMatchObject({ jobCount: 0, amountCents: 0, overlapReviewNeeded: true });
  });
});
