import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, PATCH } from "@/app/api/presentations/[id]/route";

const { client, upsert, fixtureRow } = vi.hoisted(() => {
  const fixtureRow: Record<string, unknown> = {
    id: "00000000-0000-0000-0000-000000000001",
    client_name: "Example Customer",
    tier: "biannual",
    home_sqft: 1800,
    status: "draft",
    monthly_rate: 363,
    override_tier: "biannual",
    annual_rate: 726,
  };
  const upsert = vi.fn((row: Record<string, unknown>) => {
    Object.assign(fixtureRow, row);
    return { select: () => ({ single: async () => ({ data: fixtureRow, error: null }) }) };
  });
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: fixtureRow, error: null }) }),
      }),
      upsert,
    }),
  };
  return { client, upsert, fixtureRow };
});

vi.mock("@/lib/persistence/config", () => ({ isCloudPersistenceConnected: () => true }));
vi.mock("@/lib/persistence/supabase/client", () => ({ createServerSupabaseClient: () => client }));
vi.mock("@/lib/sales/sales-access", () => ({ authorizeSalesPresentationRequest: async () => ({ kind: "admin" }) }));

function params() {
  return { params: Promise.resolve({ id: String(fixtureRow.id) }) };
}

describe("presentation API enrollment savings", () => {
  beforeEach(() => {
    fixtureRow.enrollment_savings = null;
    fixtureRow.draft_payload = null;
    upsert.mockClear();
  });

  it("round-trips zero from PATCH, through storage, and through GET", async () => {
    const request = new NextRequest("https://example.invalid", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enrollmentSavings: 0 }),
    });
    const patch = await PATCH(request, params());
    expect(patch.status).toBe(200);
    expect((await patch.json()).presentation.enrollmentSavings).toBe(0);
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({
      enrollment_savings: 0,
      draft_payload: { enrollmentSavings: 0 },
    });

    const read = await GET(new NextRequest("https://example.invalid"), params());
    expect((await read.json()).presentation.enrollmentSavings).toBe(0);
  });

  it("supplies the legacy default for an unstored amount", async () => {
    const read = await GET(new NextRequest("https://example.invalid"), params());
    expect((await read.json()).presentation.enrollmentSavings).toBe(100);
  });
});
