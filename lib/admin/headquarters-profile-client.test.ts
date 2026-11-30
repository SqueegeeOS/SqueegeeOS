import { afterEach, describe, expect, it, vi } from "vitest";
import { syncHeadquartersProfile } from "./headquarters-profile-client";
import { EMPTY_LEGACY_BASELINE } from "./legacy-baseline";

vi.mock("./headquarters-local-draft", () => ({
  readLocalHeadquartersDraft: () => ({...EMPTY_LEGACY_BASELINE, configured: true, headquartersInitialized: true}),
  markLocalDraftImported: vi.fn(), clearLocalHeadquartersDraft: vi.fn(), wasLocalDraftImported: () => false,
}));
vi.mock("./headquarters-profile-server", () => ({
  isBlankHeadquartersProfile: vi.fn(), compareProfileUpdatedAt: vi.fn(),
}));
afterEach(() => vi.unstubAllGlobals());

describe("HQ profile read failures", () => {
  it.each(["offline", "http", "unhealthy"])("does not turn %s reads into first-time setup, automatic repair or draft imports", async (failure) => {
    const fetcher = vi.fn(async () => {
      if (failure === "offline") throw new Error("offline");
      if (failure === "http") return Response.json({ error: "unavailable" }, { status: 503 });
      return Response.json({ profile: null, storage: "none", healthy: false, schemaReady: true });
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await syncHeadquartersProfile();
    expect(result.readUnavailable).toBe(true);
    expect(result.needsSchemaSetup).not.toBe(true);
    expect(fetcher.mock.calls).toHaveLength(1);
  });
});
