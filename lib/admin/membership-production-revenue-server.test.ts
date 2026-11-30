import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadMembershipProductionRevenueOverview } from "./membership-production-revenue-server";

const fixture = vi.hoisted(() => ({ fail: "", truncated: "" }));
vi.mock("@/lib/persistence/supabase/client", () => ({
  isSupabaseConfigured: () => true,
  createServerSupabaseClient: () => ({ from: (table: string) => {
    const calendar = "2031-02-01T04:00:00Z"; // January 31 in Pacific time
    const member = { id: "plan-a", property_id: "p", homeowner_id: "h", agreement_id: "a", status: "active",
      annual_rate: 12, visit_price: 6, visits_per_year: 2, sales_tier: "biannual", recurring_services: [],
      payment_rail: "manual_cash_check", manual_payment_approved_at: calendar, manual_payment_approved_by: "owner",
      stripe_payment_method_id: null, payment_setup_completed_at: null };
    const addons = [
      { payment_status: "paid", customer_approved_at: calendar, amount_charged_cents: 123 },
      { payment_status: "record_only", customer_approved_at: calendar, amount_charged_cents: 987 },
      { payment_status: "paid", customer_approved_at: null, amount_charged_cents: 654 },
    ];
    const data: Record<string, Record<string, unknown>[]> = {
      memberships: [member, { ...member, id: "plan-b", status: "archived" }],
      signed_agreements: [{ id: "a", signed_at: calendar, homeowner_name: "Example" }],
      member_addon_transactions: addons,
    };
    let rows = data[table] ?? [];
    const builder = {
      select: () => builder, order: () => builder, in: () => builder,
      eq: (key: string, value: string) => { rows = rows.filter(row => row[key] === value); return builder; },
      not: (key: string, _op: string, value: null) => { rows = rows.filter(row => row[key] !== value); return builder; },
      then: (resolve: (value: unknown) => void) => resolve({ data: rows,
        count: rows.length + (fixture.truncated === table ? 1 : 0), error: fixture.fail === table ? {message: "read failed"} : null }),
    };
    return builder;
  } }),
}));

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2031-01-31T23:00:00-08:00"));
  fixture.fail = ""; fixture.truncated = "";
});
afterEach(() => vi.useRealTimers());

describe("HQ membership overview", () => {
  it("keeps planning value separate from actual checkout receipts and uses the Pacific month", async () => {
    const result = await loadMembershipProductionRevenueOverview();
    expect(result).toMatchObject({ source: "supabase", activeMembershipValue: 12, expectedYearlyMembershipRevenue: 12,
      addonRevenueCollected: 1.23, membersSignedToday: 1, membersSignedThisMonth: 1, cardOnFileCount: 0, membersOnBook: 1 });
    expect(result).not.toHaveProperty("totalCustomerRevenue");
  });
  it.each(["fail", "truncated"] as const)("keeps confirmed membership figures when add-on coverage is incomplete: %s", async (key) => {
    fixture[key] = "member_addon_transactions";
    expect(await loadMembershipProductionRevenueOverview()).toMatchObject({
      source: "supabase", membersOnBook: 1, addonRevenueCollected: null,
    });
  });
  it("doesn't claim truncated membership counts are complete", async () => {
    fixture.truncated = "memberships";
    expect((await loadMembershipProductionRevenueOverview()).source).toBe("unavailable");
  });
});
