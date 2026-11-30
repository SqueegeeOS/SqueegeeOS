import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { homeAtlasTechnicianId, type TechnicianFieldActor } from "./field-access";
import { assertTechnicianAssignedToFieldAssignment } from "./field-scope";
import type { TechnicianJobTip } from "./technician-job-tip";

type TipRow = { amount_cents: number; reported_at: string };

export class TechnicianTipUnavailable extends Error {}

async function verifyTipAssignment(actor: TechnicianFieldActor, assignmentId: string) {
  const technicianId = homeAtlasTechnicianId(actor.jobberUserId);
  if (!technicianId) throw new TechnicianTipUnavailable();
  try {
    await assertTechnicianAssignedToFieldAssignment(actor, assignmentId);
  } catch {
    throw new TechnicianTipUnavailable();
  }
  return technicianId;
}

function toTip(row: TipRow): TechnicianJobTip {
  return { amountCents: row.amount_cents, reportedAt: row.reported_at };
}

export async function loadTechnicianJobTip(
  actor: TechnicianFieldActor,
  assignmentId: string,
): Promise<TechnicianJobTip | null> {
  const technicianId = await verifyTipAssignment(actor, assignmentId);
  const db = createServiceRoleSupabaseClient();
  const closeout = await db.from("homeatlas_technician_job_closeouts")
    .select("id")
    .eq("assignment_id", assignmentId)
    .eq("technician_id", technicianId)
    .maybeSingle();
  if (closeout.error) throw new Error("Tip closeout lookup failed.");
  if (!closeout.data) throw new TechnicianTipUnavailable();
  const result = await db.from("homeatlas_technician_job_tip_reports")
    .select("amount_cents, reported_at")
    .eq("closeout_id", closeout.data.id)
    .maybeSingle();
  if (result.error) throw new Error("Tip lookup failed.");
  return result.data ? toTip(result.data as TipRow) : null;
}

export async function recordTechnicianJobTip(
  actor: TechnicianFieldActor,
  input: { assignmentId: string; amountCents: number },
): Promise<TechnicianJobTip> {
  const technicianId = await verifyTipAssignment(actor, input.assignmentId);
  const db = createServiceRoleSupabaseClient();
  const result = await db.rpc("record_homeatlas_technician_job_tip", {
    p_assignment_id: input.assignmentId,
    p_technician_id: technicianId,
    p_access_grant_id: actor.grantId,
    p_amount_cents: input.amountCents,
  }).maybeSingle();
  if (result.error) throw new Error("Tip report could not be saved.");
  if (!result.data) throw new TechnicianTipUnavailable();
  return toTip(result.data as TipRow);
}
