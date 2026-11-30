import { NextResponse } from "next/server";
import { authorizeFieldRequest } from "@/lib/field-operations/field-access";
import { isTipAssignmentId, validateTechnicianTipInput } from "@/lib/field-operations/technician-job-tip";
import { loadTechnicianJobTip, recordTechnicianJobTip, TechnicianTipUnavailable } from "@/lib/field-operations/technician-job-tip-server";

export const runtime = "nodejs";

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function failure(error: unknown) {
  return error instanceof TechnicianTipUnavailable
    ? json({ error: "Tips are only available for your assigned jobs with a saved closeout." }, 403)
    : json({ error: "Tips are temporarily unavailable. Try again or ask HQ." }, 503);
}

export async function GET(request: Request) {
  const actor = await authorizeFieldRequest(request.headers);
  if (actor?.kind !== "technician") return json({ error: "Technician Field Pass required." }, 401);
  const assignmentId = new URL(request.url).searchParams.get("assignmentId");
  if (!isTipAssignmentId(assignmentId)) return json({ error: "Choose an assigned job." }, 400);
  try {
    return json({ tip: await loadTechnicianJobTip(actor, assignmentId) });
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request) {
  const actor = await authorizeFieldRequest(request.headers);
  if (actor?.kind !== "technician") return json({ error: "Technician Field Pass required." }, 401);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Submit the tip as JSON." }, 415);
  }
  const body: unknown = await request.json().catch(() => null);
  const input = validateTechnicianTipInput(body);
  if (!input) return json({ error: "Enter a tip between $0 and $10,000." }, 400);
  try {
    return json({ tip: await recordTechnicianJobTip(actor, input) });
  } catch (error) {
    return failure(error);
  }
}
