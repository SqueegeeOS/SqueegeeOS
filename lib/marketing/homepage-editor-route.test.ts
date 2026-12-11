import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/admin/website/route";
import { issueAdminSessionToken } from "@/lib/admin/server-auth";
import { defaultHomepageContent, homepageContentSchema } from "./homepage-content";
import { getHomepageEditorState, publishHomepageDraft, saveHomepageDraft } from "./homepage-content-server";
import { revalidatePath, revalidateTag } from "next/cache";

vi.mock("./homepage-content-server", () => ({
  getHomepageEditorState: vi.fn(),
  publishHomepageDraft: vi.fn(),
  saveHomepageDraft: vi.fn(),
  HOMEPAGE_CONTENT_TAG: "public-homepage-content",
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const url = "https://www.squeegeeking.net/api/admin/website";
const origin = new URL(url).origin;
const draft = { ...defaultHomepageContent, tagline: "Fresh windows, less hassle." };
const state = { revision: 1, draft, published: defaultHomepageContent, publishedAt: null };
function request(body?: object, auth = true, requestOrigin = origin) {
  const headers = new Headers({ origin: requestOrigin, "Content-Type": "application/json" });
  if (auth) headers.set("Cookie", `squeegeeking-admin-session=${issueAdminSessionToken()}`);
  return new NextRequest(url, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ADMIN_PIN", "test-only-pin");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.mocked(getHomepageEditorState).mockResolvedValue(state);
  vi.mocked(saveHomepageDraft).mockResolvedValue(state);
  vi.mocked(publishHomepageDraft).mockResolvedValue({ ...state, revision: 2, published: draft });
});
afterEach(() => vi.unstubAllEnvs());

describe("private homepage editor", () => {
  it("fails closed without a signed admin session, even in beta", async () => {
    expect((await GET(request(undefined, false))).status).toBe(401);
    vi.stubEnv("ADMIN_PIN", "");
    vi.stubEnv("ADMIN_PRIVATE_BETA", "true");
    expect((await GET(request())).status).toBe(401);
    expect(getHomepageEditorState).not.toHaveBeenCalled();
  });
  it("does not cache or expose owner drafts publicly", async () => {
    const response = await GET(request());
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual(state);
  });
  it("rejects mutations from another site or preview environment", async () => {
    expect((await POST(request({ action: "publish", revision: 1 }, true, "https://other.example"))).status).toBe(403);
    const crossSite = request({ action: "publish", revision: 1 });
    crossSite.headers.set("sec-fetch-site", "cross-site");
    expect((await POST(crossSite)).status).toBe(403);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await POST(request({ action: "publish", revision: 1 }))).status).toBe(403);
    expect(publishHomepageDraft).not.toHaveBeenCalled();
  });
  it("saves only a draft and publishes only an explicitly saved revision", async () => {
    const saved = await POST(request({ action: "save", revision: 0, draft }));
    expect((await saved.json()).published).toEqual(defaultHomepageContent);
    expect(saveHomepageDraft).toHaveBeenCalledWith(0, draft);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect((await POST(request({ action: "publish", revision: 1, draft }))).status).toBe(400);
    const published = await POST(request({ action: "publish", revision: 1 }));
    expect((await published.json()).published).toEqual(draft);
    expect(publishHomepageDraft).toHaveBeenCalledWith(1);
    expect(revalidateTag).toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });
  it("leaves live content untouched on a concurrent change", async () => {
    vi.mocked(publishHomepageDraft).mockResolvedValue(null);
    expect((await POST(request({ action: "publish", revision: 1 }))).status).toBe(409);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("only accepts approved photo keys, nonblank copy, and no destination changes", () => {
    expect(homepageContentSchema.safeParse(defaultHomepageContent).success).toBe(true);
    for (const invalid of [{ photo: "https://other.example/image" }, { headline: " " }, { quoteUrl: "/portal" }]) {
      expect(homepageContentSchema.safeParse({ ...defaultHomepageContent, ...invalid }).success).toBe(false);
    }
  });
});
