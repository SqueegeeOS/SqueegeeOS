import { describe, expect, it } from "vitest";
import { buildMonthlyCardSetupRequest } from "./monthly-card-setup-request";
import { monthlyInstallments } from "./monthly-installments";

const now = new Date("2026-12-22T05:00:00Z");
const terms = {
  version: "annual-monthly-renewal-v1", timezone: "America/Los_Angeles", autoRenew: true,
  firstRenewalDate: "2028-01-01", renewalTermMonths: 12,
  payments: monthlyInstallments(232780, "2027-01-01").map(p => ({date: p.date!, amountCents: p.amountCents})),
} as const;
const agreement = {
  packetId: "packet", agreementId: "agreement", signedRevision: "revision-2",
  consentedRevision: "revision-2", signedAt: "2026-12-22T04:55:00Z",
  autoRenewConsentAt: "2026-12-22T04:55:00Z", stripeCustomerId: "cus_Test123",
};
const input = { terms, agreement, now, origin: "https://www.squeegeeking.net", enrollmentToken: "test_opaque_token_only_nondurable" };

describe("monthly card-only Checkout specification", () => {
  it("uses setup mode only, binds to the signed revision, and has no charge or subscription fields", () => {
    const request = buildMonthlyCardSetupRequest(input);
    expect(request).toMatchObject({mode: "setup", customer: "cus_Test123"});
    expect(request.setup_intent_data?.metadata?.signed_revision).toBe("revision-2");
    for (const name of ["line_items", "payment_intent_data", "subscription_data", "automatic_tax", "payment_method_types"]) {
      expect(request).not.toHaveProperty(name);
    }
  });
  it("fails closed if renewal consent is missing or agreement revision changed", () => {
    expect(() => buildMonthlyCardSetupRequest({...input, agreement: {...agreement, autoRenewConsentAt: undefined}})).toThrow(/affirmative consent/);
    expect(() => buildMonthlyCardSetupRequest({...input, agreement: {...agreement, consentedRevision: "revision-1"}})).toThrow(/completed monthly agreement/);
  });
  it("does not backdate; rejects changed amounts and alternate return origins", () => {
    expect(() => buildMonthlyCardSetupRequest({...input, now: new Date("2027-01-01T08:00:00Z")})).toThrow(/future first-payment/);
    const incorrectPayments = terms.payments.map((p, i) => i === 0 ? {...p, amountCents: 19397} : p);
    expect(() => buildMonthlyCardSetupRequest({...input, terms: {...terms, payments: incorrectPayments}})).toThrow(/invalid monthly schedule/);
    expect(() => buildMonthlyCardSetupRequest({...input, origin: "https://example.com"})).toThrow(/origin/);
  });
});
