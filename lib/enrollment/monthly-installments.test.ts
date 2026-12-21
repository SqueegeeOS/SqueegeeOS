import { describe, expect, it } from "vitest";
import { monthlyInstallments } from "./monthly-installments";

describe("monthly agreement draft", () => {
  it("calculates 12 exact-cent installments from the contract total", () => {
    const result = monthlyInstallments(226000, "2028-01-31");
    expect(result).toHaveLength(12);
    expect(result.slice(0, 11).every(({ amountCents }) => amountCents === 18833)).toBe(true);
    expect(result[11]).toEqual({ date: "2028-12-31", amountCents: 18837 });
    expect(result[1]?.date).toBe("2028-02-29");
    expect(result[2]?.date).toBe("2028-03-31");
    expect(result.reduce((sum, payment) => sum + payment.amountCents, 0)).toBe(226000);
  });
  it("rejects missing and impossible first charge dates", () => {
    for (const date of [undefined, "", "2027-02-29", "2027-00-01", "2027-04-31"]) {
      expect(() => monthlyInstallments(226000, date)).toThrow();
    }
  });
});
