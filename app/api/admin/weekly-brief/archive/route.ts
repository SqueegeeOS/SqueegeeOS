import { authorizeAdminRequest, getAdminAccessMode } from "@/lib/admin/server-auth";
import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { isBriefSunday } from "@/lib/field-operations/weekly-brief";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const json = (data: unknown, status = 200) => Response.json(data, { headers, status });
const table = "homeatlas_weekly_brief_archive";

export async function GET(request: Request) {
  if (getAdminAccessMode() !== "pin" || !authorizeAdminRequest(request.headers)) {
    return json({ error: "Unlock HQ to view saved briefs." }, 401);
  }

  const week = new URL(request.url).searchParams.get("week");
  if (week !== null && !isBriefSunday(week)) return json({ error: "Choose a valid week." }, 400);

  try {
    const db = createServiceRoleSupabaseClient();
    if (week === null) {
      const briefs = [];
      for (let offset = 0; ; offset += 200) {
        const { data, error } = await db.from(table).select("week_start,saved_at")
          .order("week_start", { ascending: false }).range(offset, offset + 199);
        if (error || !data) throw new Error("Archive list failed");
        briefs.push(...data);
        if (data.length < 200) break;
      }
      return json({ briefs });
    }
    const { data, error } = await db.from(table).select("pdf_base64").eq("week_start", week).maybeSingle();
    if (error) throw new Error("Archive read failed");
    if (!data) return json({ error: "No final PDF is saved for that week." }, 404);
    const pdf = Buffer.from(data.pdf_base64, "base64");
    if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-" || pdf.length > 2 * 1024 * 1024) {
      throw new Error("Invalid archived PDF");
    }
    return new Response(new Uint8Array(pdf), { headers: {
      ...headers, "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="SqueegeeKing-Field-Brief-${week}.pdf"`,
    } });
  } catch {
    return json({ error: "Couldn’t load saved briefs. Try again in a moment." }, 503);
  }
}
