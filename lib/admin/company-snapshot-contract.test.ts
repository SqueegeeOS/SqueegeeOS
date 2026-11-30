import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const commandCenter = readFileSync(new URL("../../components/admin/admin-command-center.tsx", import.meta.url), "utf8");
const snapshot = readFileSync(new URL("../../components/admin/admin-company-snapshot.tsx", import.meta.url), "utf8");

describe("HQ Overview company snapshot", () => {
  it("does not present the legacy manual scoreboard as company-wide totals", () => {
    expect(commandCenter).toContain("<AdminCompanySnapshot");
    expect(commandCenter).not.toContain("<AdminCeoScoreboard");
    expect(commandCenter).not.toContain("buildMorningBrief");
    expect(commandCenter).toContain("Manually logged jobs");
    expect(commandCenter).toContain("Not company-wide collections");
  });

  it("reads the shared Numbers source and labels money by source and coverage", () => {
    expect(snapshot).toContain("/api/admin/business-pulse?period=current_month");
    expect(snapshot).toContain('data?.coverage.jobberWork ? data.metrics.completedWorkValueCents : null');
    expect(snapshot).toContain('data?.coverage.jobberPaid ? data.metrics.paidWorkValueCents : null');
    expect(snapshot).toContain('data?.coverage.membershipArr ? data.metrics.activeArrCents : null');
    expect(snapshot).toContain("not cash deposited");
    expect(snapshot).toContain("may be behind");
  });
});
