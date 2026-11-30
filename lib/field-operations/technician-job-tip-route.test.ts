import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({
  authorize: vi.fn(),
  assertAssigned: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/field-operations/field-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./field-access")>()),
  authorizeFieldRequest: stub.authorize,
}));
vi.mock("@/lib/field-operations/field-scope", () => ({
  assertTechnicianAssignedToFieldAssignment: stub.assertAssigned,
}));
vi.mock("@/lib/persistence/supabase/client", () => ({
  createServiceRoleSupabaseClient: () => ({ from: stub.from, rpc: stub.rpc }),
}));

import { GET, PUT } from "@/app/api/field/job-tips/route";
import { dollarsToTechnicianTipCents, validateTechnicianTipInput } from "./technician-job-tip";

const assignmentId = "11111111-1111-4111-8111-111111111111";
const technicianId = "22222222-2222-4222-8222-222222222222";
const grantId = "33333333-3333-4333-8333-333333333333";
const actor = { kind: "technician", jobberUserId: `homeatlas:${technicianId}`, grantId };
const endpoint = "https://www.squeegeeking.net/api/field/job-tips";
const when = "2026-11-30T08:00:00.000Z";
function submit(input: unknown, contentType = "application/json") {
  return PUT(new Request(endpoint, {
    method: "PUT",
    headers: { "content-type": contentType },
    body: JSON.stringify(input),
  }));
}

describe("technician tips", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    stub.authorize.mockResolvedValue(actor);
    stub.assertAssigned.mockResolvedValue(undefined);
  });

  it("denies unsessioned and admin requests before looking up any job", async () => {
    stub.authorize.mockResolvedValueOnce(null).mockResolvedValueOnce({ kind: "admin" });
    expect((await GET(new Request(endpoint + "?assignmentId=" + assignmentId))).status).toBe(401);
    expect((await submit({ assignmentId, amountCents: 800 })).status).toBe(401);
    expect(stub.assertAssigned).not.toHaveBeenCalled();
    expect(stub.from).not.toHaveBeenCalled();
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("uses explicit cents and never guesses an omitted tip", async () => {
    expect(dollarsToTechnicianTipCents("18.07")).toBe(1807);
    expect(dollarsToTechnicianTipCents("0")).toBe(0);
    expect(dollarsToTechnicianTipCents("")).toBeNull();
    expect(dollarsToTechnicianTipCents("0.019")).toBeNull();
    expect(dollarsToTechnicianTipCents("10000.01")).toBeNull();
    expect(validateTechnicianTipInput({ assignmentId, amountCents: 0 })).toEqual({ assignmentId, amountCents: 0 });
    for (const amountCents of [undefined, null, -1, 0.5, "25", 1_000_001]) {
      expect((await submit({ assignmentId, amountCents })).status).toBe(400);
    }
    expect((await submit({ assignmentId, amountCents: 50, technicianId })).status).toBe(400);
    expect((await submit({ assignmentId, amountCents: 50 }, "text/plain")).status).toBe(415);
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("rejects unassigned or out-of-window jobs before using privileged data", async () => {
    stub.assertAssigned.mockRejectedValue(new Error("The job is not assigned to this technician"));
    const get = await GET(new Request(endpoint + "?assignmentId=" + assignmentId));
    expect(get.status).toBe(403);
    expect(get.headers.get("cache-control")).toBe("private, no-store");
    expect((await submit({ assignmentId, amountCents: 500 })).status).toBe(403);
    expect(stub.from).not.toHaveBeenCalled();
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("allows an optional report, update, explicit no tip, and readback on the exact closeout", async () => {
    let stored: { amount_cents: number; reported_at: string } | null = null;
    const closeoutId = "44444444-4444-4444-8444-444444444444";
    const closeout = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: { id: closeoutId }, error: null })) };
    const tip = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: stored, error: null })) };
    stub.from.mockImplementation((name) => {
      if (name === "homeatlas_technician_job_closeouts") return closeout;
      if (name === "homeatlas_technician_job_tip_reports") return tip;
      throw new Error("Unexpected read, including any owner confirmations");
    });
    stub.rpc.mockImplementation((name, input) => {
      expect(name).toBe("record_homeatlas_technician_job_tip");
      expect(input).toMatchObject({ p_assignment_id: assignmentId, p_technician_id: technicianId, p_access_grant_id: grantId });
      return { maybeSingle: async () => {
        stored = { amount_cents: input.p_amount_cents, reported_at: when };
        return { data: stored, error: null };
      } };
    });
    const read = async () => (await GET(new Request(endpoint + "?assignmentId=" + assignmentId))).json();
    expect(await read()).toEqual({ tip: null });
    for (const amountCents of [1250, 1807, 0]) {
      const saved = await submit({ assignmentId, amountCents });
      expect(saved.status).toBe(200);
      expect(await saved.json()).toEqual({ tip: { amountCents, reportedAt: when } });
      expect(await read()).toEqual({ tip: { amountCents, reportedAt: when } });
    }
    expect(closeout.eq).toHaveBeenCalledWith("assignment_id", assignmentId);
    expect(closeout.eq).toHaveBeenCalledWith("technician_id", technicianId);
    expect(tip.eq).toHaveBeenCalledWith("closeout_id", closeoutId);
  });

  it("does not save a report without a matching closeout and active assignment in storage", async () => {
    stub.rpc.mockReturnValue({ maybeSingle: async () => ({ error: null, data: null }) });
    expect((await submit({ assignmentId, amountCents: 100 })).status).toBe(403);
  });
});
