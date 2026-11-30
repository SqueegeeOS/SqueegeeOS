import { describe, expect, it } from "vitest";
import { summarizeReviewedHousecallWork } from "./reviewed-housecall-work";
import type { HistoricalJobberWorkRow } from "./recorded-jobber-work";

function job(scheduled_start: string, job_total_cents: number): HistoricalJobberWorkRow {
  return { external_job_id: "fixture", scheduled_start, job_total_cents, job_type: "ONE_OFF", is_complete: true };
}
const fixture = JSON.stringify([
  { amountCents: 123_000, jobCount: 5, firstServiceAt: "2020-05-04T19:00:00Z", overlapFrom: "2020-01-01T08:00:00Z", overlapUntil: "2021-01-01T08:00:00Z" },
  { amountCents: 27_000, jobCount: 1, firstServiceAt: "2021-02-12T19:00:00Z", overlapFrom: "2021-02-05T08:00:00Z", overlapUntil: "2021-02-20T08:00:00Z", overlapAmountCents: 27_000 },
]);

describe("reviewed historic work", () => {
  it("reads only private configured, non-overlapping aggregates", () => {
    expect(summarizeReviewedHousecallWork(fixture, [job("2021-02-12T19:00:00Z", 25_000)])).toEqual({
      amountCents: 150_000, jobCount: 6, firstServiceAt: "2020-05-04T19:00:00Z", overlapReviewNeeded: false,
    });
    expect(summarizeReviewedHousecallWork(undefined, [])).toBeNull();
    expect(summarizeReviewedHousecallWork("invalid", [])).toBeNull();
  });

  it("holds back possible imports rather than counting the same work twice", () => {
    const tagged = job("2021-02-12T19:00:00Z", 27_000);
    const early = job("2021-01-01T04:00:00Z", 11_000);
    expect(summarizeReviewedHousecallWork(fixture, [tagged])).toMatchObject({ jobCount: 5, amountCents: 123_000, overlapReviewNeeded: true });
    expect(summarizeReviewedHousecallWork(fixture, [early])).toMatchObject({ jobCount: 1, amountCents: 27_000, overlapReviewNeeded: true });
    expect(summarizeReviewedHousecallWork(fixture, [tagged, early])).toMatchObject({ jobCount: 0, amountCents: 0, overlapReviewNeeded: true });
  });
});
