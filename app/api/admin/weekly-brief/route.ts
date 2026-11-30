import { NextResponse } from "next/server";
import { authorizeAdminRequest, getAdminAccessMode } from "@/lib/admin/server-auth";
import { z } from "zod";
import { loadWeeklyBrief, saveBriefTip } from "@/lib/field-operations/weekly-brief-server";

const headers = { "Cache-Control": "private, no-store" };
const json = (value: unknown, status=200) => NextResponse.json(value, {status,headers});
const authorized = (request: Request) => getAdminAccessMode() === "pin" && authorizeAdminRequest(request.headers);

export async function GET(request: Request) {
  if (!authorized(request)) return json({error:"Unlock private HQ to view this brief."},401);
  try {
    const brief = await loadWeeklyBrief(new URL(request.url).searchParams.get("week"));
    return brief ? json(brief) : json({error:"Choose a completed Sunday–Saturday week in the archive."},404);
  } catch {
    return json({error:"The weekly brief could not load from its source. Refresh to retry."},503);
  }
}

const tipInput = z.object({closeoutId:z.uuid(), amountCents:z.number().int().min(0).max(1_000_000)}).strict();
export async function PATCH(request: Request) {
  if (!authorized(request)) return json({error:"Unlock private HQ first."},401);
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") return json({error:"Invalid request."},403);
  const parsed = tipInput.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return json({error:"Enter a valid total tip for this job."},400);
  try {
    return await saveBriefTip(parsed.data.closeoutId,parsed.data.amountCents)
      ? json({saved:true}) : json({error:"Tyler’s closeout was not found."},404);
  } catch {
    return json({error:"This tip wasn’t saved. Refresh and try again."},503);
  }
}
