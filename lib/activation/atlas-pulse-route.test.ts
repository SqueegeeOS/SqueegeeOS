import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/activation/route";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/activation/atlas-pulse-server", () => ({
  loadAtlasPulseDashboard: load,
  loadAtlasPulseUniversalSearch: vi.fn(),
}));

afterEach(() => {
  load.mockReset();
  vi.unstubAllEnvs();
});

describe("Atlas Pulse route", () => {
  it("does not load private data for an unauthorized request", async () => {
    vi.stubEnv("ADMIN_PIN", "activation-test-pin");
    const response = await GET(new Request("http://localhost/api/admin/activation"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(load).not.toHaveBeenCalled();
  });

  it("never marks a successful authenticated snapshot cacheable", async () => {
    vi.stubEnv("ADMIN_PIN", "activation-test-pin");
    load.mockResolvedValue({ connected: true, jobberLastVisitObservedAt: null });
    const response = await GET(new Request("http://localhost/api/admin/activation", {
      headers: { "x-admin-pin": "activation-test-pin" },
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ connected: true, jobberLastVisitObservedAt: null });
  });
});
