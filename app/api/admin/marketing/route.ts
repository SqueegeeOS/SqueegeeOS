import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE_NAME, getAdminAccessMode, verifyAdminSessionToken } from "@/lib/admin/server-auth";
import { mediaRefSchema, queueActionSchema } from "@/lib/marketing/content-queue";
import { createMarketingDraft, finishMarketingUpload, getMarketingQueue, prepareMarketingUpload, saveMarketingDraft, setMarketingApproval, signMarketingMedia } from "@/lib/marketing/content-queue-server";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers });
function isOwner(request: NextRequest) {
  return getAdminAccessMode() === "pin" && verifyAdminSessionToken(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
}
function isSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin || (fetchSite && fetchSite !== "same-origin")) return false;
  if (process.env.VERCEL_ENV === "production") return origin === "https://www.squeegeeking.net" || origin === "https://squeegeeking.net";
  const host = request.headers.get("host") ?? request.nextUrl.host;
  return origin === `http://${host}` || origin === `https://${host}`;
}
export async function GET(request: NextRequest) {
  if (!isOwner(request)) return reply({ error: "Unlock HQ to view the content queue." }, 401);
  try {
    const source = request.nextUrl.searchParams.get("source");
    const id = request.nextUrl.searchParams.get("id");
    if (source || id) {
      const parsed = mediaRefSchema.safeParse({ source, id });
      if (!parsed.success) return reply({ error: "Invalid media reference." }, 400);
      const url = await signMarketingMedia(parsed.data);
      return url ? NextResponse.redirect(url, { status: 307, headers }) : reply({ error: "Media is not available." }, 404);
    }
    return reply(await getMarketingQueue());
  } catch { return reply({ error: "Private marketing storage unavailable. Refresh HQ." }, 503); }
}
export async function POST(request: NextRequest) {
  if (!isOwner(request)) return reply({ error: "Unlock HQ to change marketing drafts." }, 401);
  if (!isSameOrigin(request) || !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return reply({ error: "This change must come from HQ." }, 403);
  if (process.env.VERCEL_ENV === "preview") return reply({ error: "Preview deployment cannot update live drafts." }, 403);
  let raw: unknown;
  try {
    const body = await request.text();
    if (body.length > 20_000) return reply({ error: "Content is too long." }, 413);
    raw = JSON.parse(body);
  } catch { return reply({ error: "Invalid content." }, 400); }
  const parsed = queueActionSchema.safeParse(raw);
  if (!parsed.success) return reply({ error: "Check your draft or required review confirmations." }, 400);
  const change = parsed.data;
  try {
    if (change.action === "prepareUpload") return reply(await prepareMarketingUpload(change.mimeType, change.sizeBytes));
    if (change.action === "finishUpload") {
      const asset = await finishMarketingUpload(change.id);
      return asset ? reply({ asset }) : reply({ error: "Upload not found." }, 404);
    }
    const result = change.action === "create" ? await createMarketingDraft(change.id, change.content)
      : change.action === "save" ? await saveMarketingDraft(change.id, change.revision, change.content)
      : await setMarketingApproval(change.id, change.revision, change.action === "approve");
    return result ? reply({ draft: result }) : reply({ error: "The saved revision changed. Refresh before retrying." }, 409);
  } catch { return reply({ error: "Could not confirm this private change. Refresh to verify or try again." }, 503); }
}
