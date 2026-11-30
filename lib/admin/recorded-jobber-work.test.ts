import { describe, expect, it } from "vitest";
import { summarizeRecordedJobberWork, type HistoricalJobberWorkRow } from "./recorded-jobber-work";

const job = (id: string, changes: Partial<HistoricalJobberWorkRow> = {}): HistoricalJobberWorkRow => ({
  external_job_id:id, scheduled_start:"2025-02-01T12:00:00Z", job_total_cents:20000, job_type:"ONE_OFF", is_complete:true, ...changes,
});

describe("recorded lifetime Jobber work",()=>{
  it("counts each fully completed one-time job once, with the earliest included date",()=>{
    expect(summarizeRecordedJobberWork([
      job("one"), job("one",{scheduled_start:"2025-02-02T12:00:00Z"}),
      job("two",{job_total_cents:45000,scheduled_start:"2024-06-24T17:00:00Z"}),
    ])).toEqual({amountCents:65000,jobCount:2,firstServiceAt:"2024-06-24T17:00:00Z"});
  });
  it("excludes partial, recurring, unpriced, and conflicting totals",()=>{
    expect(summarizeRecordedJobberWork([
      job("partial"),job("partial",{is_complete:false}),
      job("recurring",{job_type:"RECURRING"}),
      job("unknown",{job_total_cents:null}),
      job("conflict"),job("conflict",{job_total_cents:21000}),
    ])).toBeNull();
  });
});
