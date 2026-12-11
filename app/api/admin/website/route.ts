import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ADMIN_SESSION_COOKIE_NAME, getAdminAccessMode, verifyAdminSessionToken } from "@/lib/admin/server-auth";
import { homepageContentSchema } from "@/lib/marketing/homepage-content";
import { getHomepageEditorState, HOMEPAGE_CONTENT_TAG, publishHomepageDraft, saveHomepageDraft } from "@/lib/marketing/homepage-content-server";

const revision = z.number().int().min(0).max(2147483646);
const changeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), revision, draft: homepageContentSchema }),
  z.strictObject({ action: z.literal("publish"), revision }),
]);
const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
function isOwner(request: NextRequest) {
  return getAdminAccessMode() === "pin" && verifyAdminSessionToken(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
}

function isSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin || (fetchSite && fetchSite !== "same-origin")) return false;
  // On Vercel the internal Next URL may use a different host/scheme from
  // the browser. This editor is only published on the verified HQ domains.
  if (process.env.VERCEL_ENV === "production") {
    return origin === "https://www.squeegeeking.net" || origin === "https://squeegeeking.net";
  }
  const host = request.headers.get("host") ?? request.nextUrl.host;
  return origin === `http://${host}` || origin === `https://${host}`;
}

export async function GET(request: NextRequest) {
  if (!isOwner(request)) return reply({ error: "Unlock HQ to open the website editor." }, 401);
  try { return reply(await getHomepageEditorState()); }
  catch { return reply({ error: "Website storage is unavailable. Nothing was changed." }, 503); }
}

export async function POST(request: NextRequest) {
  if (!isOwner(request)) return reply({ error: "Unlock HQ to edit the website." }, 401);
  if (!isSameOrigin(request) ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return reply({ error: "This change must come from the HQ editor." }, 403);
  }
  if (process.env.VERCEL_ENV === "preview") return reply({ error: "This deployment is preview-only." }, 403);
  let raw: unknown;
  try {
    const body = await request.text();
    if (body.length > 12_000) return reply({ error: "Website copy is too long." }, 413);
    raw = JSON.parse(body);
  } catch { return reply({ error: "Invalid website content." }, 400); }
  const parsed = changeSchema.safeParse(raw);
  if (!parsed.success) return reply({ error: "Check the editable fields and try again." }, 400);
  const change = parsed.data;
  try {
    const result = change.action === "save"
      ? await saveHomepageDraft(change.revision, change.draft)
      : await publishHomepageDraft(change.revision);
    if (!result) return reply({ error: "The saved version changed. Reload the editor before trying again." }, 409);
    if (change.action === "publish") {
      revalidateTag(HOMEPAGE_CONTENT_TAG, { expire: 0 });
      revalidatePath("/");
    }
    return reply(result);
  } catch {
    return reply({ error: "Could not confirm the change. Reload to check the current version before retrying." }, 503);
  }
}
