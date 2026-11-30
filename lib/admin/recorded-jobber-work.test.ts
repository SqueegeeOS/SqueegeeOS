import { describe, expect, it } from "vitest";
import { summarizeRecordedJobberHistory, type HistoricalJobberWorkRow } from "./recorded-jobber-work";

const job = (id: string, changes: Partial<HistoricalJobberWorkRow> = {}): HistoricalJobberWorkRow => ({
  external_job_id:id, scheduled_start:"2025-02-01T12:00:00Z", job_total_cents:20000, job_type:"ONE_OFF", is_complete:true, ...changes,
});

describe("recorded lifetime Jobber work",()=>{
  it("counts each fully completed one-time job once, with the earliest included date",()=>{
    expect(summarizeRecordedJobberHistory([
      job("one"), job("one",{scheduled_start:"2025-02-02T12:00:00Z"}),
      job("two",{job_total_cents:45000,scheduled_start:"2024-06-24T17:00:00Z"}),
    ]).lifetime).toEqual({amountCents:65000,jobCount:2,firstServiceAt:"2024-06-24T17:00:00Z"});
  });
  it("excludes partial, recurring, unpriced, and conflicting totals",()=>{
    expect(summarizeRecordedJobberHistory([
      job("partial"),job("partial",{is_complete:false}),
      job("recurring",{job_type:"RECURRING"}),
      job("unknown",{job_total_cents:null}),
      job("conflict"),job("conflict",{job_total_cents:21000}),
    ]).lifetime).toBeNull();
  });
  it("partitions each completed job once at the Pacific plan launch day", () => {
    const result = summarizeRecordedJobberHistory([
      job("early", { scheduled_start: "2026-07-09T06:59:59Z", visit_invoice_status: "paid" }),
      job("boundary", { scheduled_start: "2026-07-09T07:00:00Z", visit_invoice_status: "PAID" }),
      job("spans", { scheduled_start: "2026-07-08T23:00:00Z", visit_invoice_status: "NONE" }),
      job("spans", { scheduled_start: "2026-07-10T20:00:00Z", visit_invoice_status: "awaiting_payment" }),
    ]);
    expect(result.lifetime?.amountCents).toBe(60_000);
    expect(result.planEras?.before).toEqual({ amountCents: 20_000, jobCount: 1, markedPaidCents: 20_000 });
    expect(result.planEras?.after).toEqual({ amountCents: 40_000, jobCount: 2, markedPaidCents: 20_000 });
  });

  it("does not mistake missing or conflicting invoice status for a paid job", () => {
    const result = summarizeRecordedJobberHistory([
      job("before", { visit_invoice_status: "PERMISSION_HIDDEN" }),
      job("after", { scheduled_start: "2026-07-10T20:00:00Z", visit_invoice_status: "paid" }),
      job("after", { scheduled_start: "2026-07-11T20:00:00Z", visit_invoice_status: "past_due" }),
    ]);
    expect(result.planEras?.before.markedPaidCents).toBeNull();
    expect(result.planEras?.after.markedPaidCents).toBe(0);
  });
  it("compares the same season, excludes today's work, and does not backfill absent history", () => {
    const rows = [
      job("coverage", { scheduled_start: "2024-06-25T18:00:00Z" }),
      job("prior", { scheduled_start: "2025-11-30T07:59:59Z" }),
      job("current", { scheduled_start: "2026-11-30T07:59:59Z", job_total_cents: 35_000 }),
      job("too-recent", { scheduled_start: "2026-11-30T08:00:00Z" }),
    ];
    const now = new Date("2026-11-30T09:00:00Z");
    expect(summarizeRecordedJobberHistory(rows, now).comparison).toEqual({
      prior: { start: "2025-07-09", through: "2025-11-29", amountCents: 20_000, jobCount: 1 },
      current: { start: "2026-07-09", through: "2026-11-29", amountCents: 35_000, jobCount: 1 },
    });
    expect(summarizeRecordedJobberHistory(rows.slice(1), now).comparison).toBeNull();
  });
});
