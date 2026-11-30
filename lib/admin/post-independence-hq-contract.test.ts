import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("post-independence Headquarters defaults", () => {
  it("puts Tyler's active work and tools on Team instead of a readiness experiment", () => {
    const hub = read("components/admin/technician-hub-page.tsx");
    const operations = read("components/admin/technician-operations-hub.tsx");
    const profile = read("components/admin/technician-profile-page.tsx");
    const access = read("components/admin/technician-access-page.tsx");

    expect(hub).toContain("TechnicianOperationsHub");
    expect(operations).toContain("Tyler Germany");
    expect(operations).toContain("/hq/technicians/access");
    expect(operations).toContain("/hq/growth");
    expect(operations).not.toMatch(/independence experiment|owner time buyback/i);
    expect(profile).not.toMatch(/readiness ledger|independent-day trials/i);
    expect(access).not.toContain("TechnicianReadinessPanel");
  });

  it("keeps field access, and excludes historical planning reads from daily attention", () => {
    const access = read("app/hq/technicians/access/page.tsx");
    const attention = read("lib/admin/owner-attention-server.ts");
    const api = read("app/api/admin/care-operations/jobber/today/route.ts");

    expect(access).toContain("TechnicianAccessPage");
    expect(attention).not.toMatch(/loadTechnicianReadinessSnapshot|loadOwnerLeverageSnapshot/);
    expect(api).toContain("authorizeAdminRequest");
  });

  it("opens live weekly field operations in Growth and keeps planning accessible", () => {
    const route = read("app/hq/growth/page.tsx");
    const brief = read("components/admin/weekly-field-brief-page.tsx");
    const archive = read("app/hq/growth/planning/page.tsx");

    expect(route).toContain("WeeklyFieldBriefPage");
    expect(route).not.toContain("GrowthCommandCenterPage");
    expect(brief).toContain("/api/admin/weekly-brief");
    expect(brief).toContain("Week ending");
    expect(brief).toContain("Owner-confirmed tips");
    expect(brief).toContain("/hq/growth/planning");
    expect(brief).not.toContain("Independent production");
    expect(archive).toContain("GrowthCommandCenterPage");
  });
});
