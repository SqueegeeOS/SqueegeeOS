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

  it("leads with the recorded lifetime and leaves the detailed breakdown in Numbers", () => {
    expect(snapshot).toContain("/api/admin/business-pulse?period=current_month");
    expect(snapshot).toContain("data?.recordedJobberWork");
    expect(snapshot).toContain("fully completed one-time jobs");
    expect(snapshot).toContain("cash deposits");
    expect(snapshot).toContain("may be behind");
    expect(snapshot).not.toContain("paidWorkValueCents");
    expect(commandCenter.indexOf("<AdminCompanySnapshot")).toBeLessThan(commandCenter.indexOf("<OwnerAttentionQueue"));
  });
});
