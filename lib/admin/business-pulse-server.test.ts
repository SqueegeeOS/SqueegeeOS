import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/business-pulse/route";

const fixture = vi.hoisted(() => ({
  failTable: "",
  hiddenInvoice: false,
  jobberSeenAt: "2026-11-30T12:30:00.000Z",
  jobRows: 501,
  seenRanges: [] as Array<[string, number, number]>,
}));

vi.mock("@/lib/persistence/supabase/client", () => {
  const chain = (table: string) => {
    const fail = () => table === fixture.failTable ? { message: "internal data read failed" } : null;
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      neq: vi.fn(() => builder),
      gte: vi.fn(() => builder),
      lt: vi.fn(() => builder),
      in: vi.fn(() => builder),
      not: vi.fn(() => builder),
      order: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      range: async (from: number, to: number) => {
        fixture.seenRanges.push([table, from, to]);
        if (fail()) return { data: null, error: fail() };
        if (table !== "jobber_visit_projections") return { data: [], error: null };
        const data = Array.from({ length: Math.max(0, Math.min(to + 1, fixture.jobRows) - from) }, (_, offset) => ({
          external_job_id: `id-${from + offset}`,
          scheduled_start: "2026-11-15T10:00:00.000Z",
          is_complete: true,
          job_total_cents: 100,
          visit_invoice_status: fixture.hiddenInvoice && from + offset === 0 ? "PERMISSION_HIDDEN" : "paid",
        }));
        return { data, error: null };
      },
      maybeSingle: async () => ({
        data: table === "jobber_connections"
          ? { status: "connected", last_verified_at: "2026-11-30T13:00:00.000Z" }
          : { last_seen_at: fixture.jobberSeenAt },
        error: fail(),
      }),
      then: (resolve: (result: { data: []; error: ReturnType<typeof fail> }) => void) => resolve({ data: [], error: fail() }),
    };
    return builder;
  };
  return {
    isSupabaseConfigured: () => true,
    isServiceRoleConfigured: () => true,
    createServerSupabaseClient: () => ({ from: chain }),
  };
});

const route = (authenticated = true) => GET(new Request("http://localhost/api/admin/business-pulse?period=current_month", {
  headers: authenticated ? { "x-admin-pin": "pulse-test-pin" } : {},
}));

describe("Business Pulse API", () => {
  beforeEach(() => {
    vi.stubEnv("ADMIN_PIN", "pulse-test-pin");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T13:00:00.000Z"));
    fixture.failTable = "";
    fixture.hiddenInvoice = false;
    fixture.jobberSeenAt = "2026-11-30T12:30:00.000Z";
    fixture.jobRows = 501;
    fixture.seenRanges = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("refuses a request without admin authorization before reading data", async () => {
    const response = await route(false);
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fixture.seenRanges).toHaveLength(0);
  });

  it("reads every page and exposes the latest visit observation, not the token verification", async () => {
    const response = await route();
    expect(response.headers.get("cache-control")).toBe("no-store");
    const snapshot = await response.json();
    expect(snapshot.metrics.jobsMarkedPaid).toBe(501);
    expect(snapshot.metrics.paidWorkValueCents).toBe(50_100);
    expect(snapshot.coverage.jobberPaid).toBe(true);
    expect(snapshot.sources.jobber).toMatchObject({ status: "healthy", lastEventAt: fixture.jobberSeenAt });
    expect(fixture.seenRanges).toContainEqual(["jobber_visit_projections", 500, 999]);
  });

  it("separates a stale stored mirror from unavailable source data", async () => {
    fixture.jobberSeenAt = "2026-11-30T10:00:00.000Z";
    fixture.failTable = "memberships";
    const snapshot = await (await route()).json();
    expect(snapshot.coverage).toMatchObject({ jobberWork: true, membershipArr: false, propertyLinks: false });
    expect(snapshot.sources.jobber).toMatchObject({ status: "attention", lastEventAt: fixture.jobberSeenAt });
    expect(snapshot.sources.homeAtlas.status).toBe("attention");
    expect(snapshot.metrics.jobsMarkedPaid).toBe(501);
    expect(snapshot.warnings).toContain("Memberships could not load. Try refreshing.");
    expect(JSON.stringify(snapshot)).not.toContain("internal data read failed");
  });

  it("does not imply zero revenue if Jobber invoice access is hidden", async () => {
    fixture.hiddenInvoice = true;
    const snapshot = await (await route()).json();
    expect(snapshot.coverage).toMatchObject({ jobberWork: true, jobberPaid: false, jobberHistory: false });
    expect(snapshot.metrics.jobsCompleted).toBe(501);
    expect(snapshot.sources.jobber.status).toBe("attention");
  });

  it("does not serve a capped source as complete", async () => {
    fixture.jobRows = 5_001;
    const snapshot = await (await route()).json();
    expect(snapshot.coverage).toMatchObject({ jobberWork: false, jobberPaid: false, jobberHistory: true });
    expect(snapshot.warnings).toContain("Jobber jobs exceeded the reporting limit; affected totals are unavailable.");
    expect(fixture.seenRanges).toContainEqual(["jobber_visit_projections", 5000, 5000]);
  });
});
