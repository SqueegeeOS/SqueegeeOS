import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/weekly-brief/archive/route";

const mocks = vi.hoisted(() => ({
  authorized: vi.fn(), mode: vi.fn(), client: vi.fn(),
}));
vi.mock("@/lib/admin/server-auth", () => ({
  authorizeAdminRequest: mocks.authorized,
  getAdminAccessMode: mocks.mode,
}));
vi.mock("@/lib/persistence/supabase/client", () => ({
  createServiceRoleSupabaseClient: mocks.client,
}));
const request = (q = "") => new Request("https://example.test/api/admin/weekly-brief/archive" + q);
const pdf = Buffer.from("%PDF-1.4\n%%EOF");
describe("private weekly PDF archive", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.mode.mockReturnValue("pin");
    mocks.authorized.mockReturnValue(true);
  });
  it("never queries the archive in beta or without the HQ credential", async () => {
    mocks.mode.mockReturnValueOnce("beta");
    expect((await GET(request())).status).toBe(401);
    mocks.authorized.mockReturnValueOnce(false);
    const result = await GET(request("?week=2026-11-29"));
    expect(result.status).toBe(401);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.client).not.toHaveBeenCalled();
  });
  it("lists dates without including PDF contents", async () => {
    const select = vi.fn().mockReturnValue({ order: () => ({
      range: () => ({ data: [{ week_start: "2026-11-29", saved_at: "2026-12-06T14:00:00Z" }], error: null }),
    }) });
    mocks.client.mockReturnValue({ from: () => ({ select }) });
    expect((await (await GET(request())).json()).briefs[0].week_start).toBe("2026-11-29");
    expect(select).toHaveBeenCalledWith("week_start,saved_at");
  });
  it("validates week and serves the exact stored bytes as an attachment", async () => {
    expect((await GET(request("?week=2026-12-01"))).status).toBe(400);
    expect(mocks.client).not.toHaveBeenCalled();
    const eq = vi.fn().mockReturnValue({ maybeSingle: async () => ({
      data: { pdf_base64: pdf.toString("base64") }, error: null,
    }) });
    mocks.client.mockReturnValue({ from: () => ({ select: () => ({ eq }) }) });
    const result = await GET(request("?week=2026-11-29"));
    expect(result.status).toBe(200);
    expect(eq).toHaveBeenCalledWith("week_start", "2026-11-29");
    expect(result.headers.get("content-type")).toBe("application/pdf");
    expect(result.headers.get("content-disposition")).toContain("attachment;");
    expect(Buffer.from(await result.arrayBuffer())).toEqual(pdf);
  });
});
