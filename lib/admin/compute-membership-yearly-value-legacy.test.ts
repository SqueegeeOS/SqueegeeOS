import { describe, expect, it } from "vitest";
import { computeMembershipYearlyValue } from "./compute-membership-yearly-value";

describe("legacy membership annual values", () => {
  it("counts a legacy item already included in the annual total only once", () => {
    expect(computeMembershipYearlyValue({
      annual_rate: 982.50, visit_price: 400, visits_per_year: 2,
      recurring_services: [{ status: "active", annual_value_cents: 18250 }],
    })).toBe(982.50);
  });

  it("keeps a later addition separate from legacy items already included", () => {
    expect(computeMembershipYearlyValue({
      annual_rate: 982.50, visit_price: 400, visits_per_year: 2,
      recurring_services: [
        { status: "active", annual_value_cents: 18250 },
        { status: "active", annual_value_cents: 11111 },
      ],
    })).toBe(1093.61);
  });

  it("stops counting a paused legacy item even when it is in the stored total", () => {
    expect(computeMembershipYearlyValue({
      annual_rate: 982.50, visit_price: 400, visits_per_year: 2,
      recurring_services: [
        { status: "paused", annual_value_cents: 18250 },
        { status: "active", annual_value_cents: 11111 },
      ],
    })).toBe(911.11);
  });

  it("preserves the stored annual price if the difference is not explained", () => {
    expect(computeMembershipYearlyValue({
      annual_rate: 913, visit_price: 400, visits_per_year: 2,
      recurring_services: [{ status: "active", annual_value_cents: 18250 }],
    })).toBe(1095.50);
  });

  it("does not guess which price is already included when matches disagree", () => {
    expect(computeMembershipYearlyValue({
      annual_rate: 982.50, visit_price: 400, visits_per_year: 2,
      recurring_services: [
        { status: "active", annual_value_cents: 18250 },
        { status: "paused", annual_value_cents: 18250 },
      ],
    })).toBe(1165);
  });
});
