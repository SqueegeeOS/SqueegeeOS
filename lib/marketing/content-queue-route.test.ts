import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/admin/marketing/route";
import { issueAdminSessionToken } from "@/lib/admin/server-auth";
import { canApprove, contentDraftSchema, emptyDraft, isValidPacificPlan, marketingUploadPath, queueActionSchema } from "./content-queue";
import { createMarketingDraft, finishMarketingUpload, getMarketingQueue, prepareMarketingUpload, saveMarketingDraft, setMarketingApproval, signMarketingMedia } from "./content-queue-server";
import { readFileSync } from "node:fs";

vi.mock("./content-queue-server", () => ({
  createMarketingDraft: vi.fn(), finishMarketingUpload: vi.fn(), getMarketingQueue: vi.fn(), prepareMarketingUpload: vi.fn(), saveMarketingDraft: vi.fn(), setMarketingApproval: vi.fn(), signMarketingMedia: vi.fn(),
}));
const url = "https://www.squeegeeking.net/api/admin/marketing";
const id = "e1111111-1111-4111-8111-111111111111";
const media = { source: "field" as const, id: "e2222222-2222-4222-8222-222222222222" };
const content = { ...emptyDraft, title: "Before/after", captions: { ...emptyDraft.captions, instagram: "Real window cleaning in Chico." }, media: [media], plannedFor: "2026-12-30T10:00" };
const draft = { id, revision: 0, content, approvedAt: null, updatedAt: "2026-12-29T00:00:00Z" };
const review = { publicationRights: true, privacyChecked: true, accurateAndFinal: true };
const request = (body?: object, options: { auth?: boolean; origin?: string; path?: string; fetchSite?: string } = {}) => {
  const headers = new Headers({ origin: options.origin ?? new URL(url).origin, "Content-Type": "application/json" });
  if (options.fetchSite) headers.set("sec-fetch-site", options.fetchSite);
  if (options.auth !== false) headers.set("Cookie", `squeegeeking-admin-session=${issueAdminSessionToken()}`);
  return new NextRequest(url + (options.path ?? ""), body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ADMIN_PIN", "test-only-owner-pin");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.mocked(getMarketingQueue).mockResolvedValue({ drafts: [draft], fieldGroups: [], uploads: [] });
  vi.mocked(createMarketingDraft).mockResolvedValue(draft);
  vi.mocked(saveMarketingDraft).mockResolvedValue({ ...draft, revision: 1 });
  vi.mocked(setMarketingApproval).mockResolvedValue({ ...draft, revision: 1, approvedAt: "2026-12-29T12:00:00Z" });
  vi.mocked(signMarketingMedia).mockResolvedValue("https://example.test/signed-private-object");
});
afterEach(() => vi.unstubAllEnvs());

describe("private owner marketing queue", () => {
  it("requires signed owner cookie for data, preview and mutation and rejects beta", async () => {
    expect((await GET(request(undefined, { auth: false }))).status).toBe(401);
    expect((await GET(request(undefined, { auth: false, path: `?source=field&id=${media.id}` }))).status).toBe(401);
    expect((await POST(request({ action: "create", id, content }, { auth: false }))).status).toBe(401);
    vi.stubEnv("ADMIN_PIN", "");
    vi.stubEnv("ADMIN_PRIVATE_BETA", "true");
    expect((await GET(request())).status).toBe(401);
    expect(getMarketingQueue).not.toHaveBeenCalled();
    expect(signMarketingMedia).not.toHaveBeenCalled();
    expect(createMarketingDraft).not.toHaveBeenCalled();
  });
  it("returns private no-store content and signs only recognized media references", async () => {
    const response = await GET(request());
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ drafts: [draft], fieldGroups: [], uploads: [] });
    expect((await GET(request(undefined, { path: "?source=field&id=../private" }))).status).toBe(400);
    const image = await GET(request(undefined, { path: `?source=field&id=${media.id}` }));
    expect(image.status).toBe(307);
    expect(image.headers.get("cache-control")).toBe("private, no-store");
    expect(image.headers.get("referrer-policy")).toBe("no-referrer");
    expect(signMarketingMedia).toHaveBeenCalledExactlyOnceWith(media);
  });
  it("rejects cross-origin and preview mutations", async () => {
    const payload = { action: "create", id, content };
    expect((await POST(request(payload, { origin: "https://example.test" }))).status).toBe(403);
    expect((await POST(request(payload, { fetchSite: "cross-site" }))).status).toBe(403);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await POST(request(payload))).status).toBe(403);
    expect(createMarketingDraft).not.toHaveBeenCalled();
  });
  it("saves and reviews an explicitly identified revision without any publish action", async () => {
    expect((await POST(request({ action: "create", id, content }))).status).toBe(200);
    expect(createMarketingDraft).toHaveBeenCalledExactlyOnceWith(id, content);
    expect((await POST(request({ action: "approve", id, revision: 0, review: { ...review, publicationRights: false } }))).status).toBe(400);
    expect((await POST(request({ action: "publish", id, revision: 0, review }))).status).toBe(400);
    expect(setMarketingApproval).not.toHaveBeenCalled();
    expect((await POST(request({ action: "approve", id, revision: 0, review }))).status).toBe(200);
    expect(setMarketingApproval).toHaveBeenCalledExactlyOnceWith(id, 0, true);
    expect((await POST(request({ action: "save", id, revision: 1, content }))).status).toBe(200);
    expect(saveMarketingDraft).toHaveBeenCalledExactlyOnceWith(id, 1, content);
    vi.mocked(setMarketingApproval).mockResolvedValue(null);
    expect((await POST(request({ action: "reopen", id, revision: 1 }))).status).toBe(409);
  });
  it("validates upload size and format and only accepts server-generated private references", async () => {
    expect((await POST(request({ action: "prepareUpload", mimeType: "text/html", sizeBytes: 120 }))).status).toBe(400);
    expect((await POST(request({ action: "prepareUpload", mimeType: "video/mp4", sizeBytes: 30_000_000 }))).status).toBe(400);
    expect(prepareMarketingUpload).not.toHaveBeenCalled();
    expect((await POST(request({ action: "finishUpload", id: "some/private/path" }))).status).toBe(400);
    expect(finishMarketingUpload).not.toHaveBeenCalled();
    expect(marketingUploadPath(id, "video/mp4")).toBe(`owner/${id}.mp4`);
    expect(() => marketingUploadPath("../arbitrary", "video/mp4")).toThrow();
    expect(contentDraftSchema.safeParse({ ...content, media: [{ ...media, url: "https://external.example" }] }).success).toBe(false);
    expect(contentDraftSchema.safeParse({ ...content, media: [media, media] }).success).toBe(false);
    expect(queueActionSchema.safeParse({ action: "create", id, content, status: "published" }).success).toBe(false);
    expect(canApprove(content)).toBe(true);
    expect(canApprove({ ...content, media: [] })).toBe(false);
    expect(canApprove({ ...content, captions: emptyDraft.captions })).toBe(false);
    expect(isValidPacificPlan("2026-02-30T10:00")).toBe(false);
  });
  it("has a private navigation route and denies browser storage users by migration", () => {
    const page = readFileSync(new URL("../../app/hq/marketing/page.tsx", import.meta.url), "utf8");
    expect(page).toContain('getAdminAccessMode() !== "pin"');
    expect(page).toContain("verifyAdminSessionToken");
    const nav = readFileSync(new URL("../../components/admin/hq-founder-nav.tsx", import.meta.url), "utf8");
    expect(nav).toContain('href: "/hq/marketing"');
    const migration = readFileSync(new URL("../persistence/supabase/migrations/20261229191900_private_marketing_queue.sql", import.meta.url), "utf8");
    for (const table of ["hq_marketing_drafts", "hq_marketing_uploads"]) {
      expect(migration).toContain(`alter table public.${table} enable row level security`);
      expect(migration).toContain(`revoke all on table public.${table} from public, anon, authenticated`);
    }
    expect(migration).toContain("'homeatlas-marketing-private','homeatlas-marketing-private',false");
    expect(migration).toContain("on storage.objects for all to service_role");
  });
});
