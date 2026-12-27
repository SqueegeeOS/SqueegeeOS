import { describe, expect, it } from "vitest";
import { verifyFixedInstallmentSetup, type MonthlySetupEvidence } from "./fixed-installment-setup-binding";
const expected = { account: "acct_expected", livemode: false, packetId: "packet",
  agreementId: "agreement", signedRevision: "revision2", signedAt: "2026-12-22T00:00:00Z",
  sessionId: "cs_current", customerId: "cus_expected" };
const evidence: MonthlySetupEvidence = { account: expected.account, livemode: false,
  sessionId: expected.sessionId, sessionMode: "setup", sessionStatus: "complete", sessionSetupIntentId: "seti_right",
  sessionCustomerId: expected.customerId, intentId: "seti_right", intentStatus: "succeeded", intentUsage: "off_session",
  intentCustomerId: expected.customerId, intentPaymentMethodId: "pm_right", paymentMethodId: "pm_right",
  paymentMethodCustomerId: expected.customerId, paymentMethodType: "card",
  metadata: { homeatlas_operation: "fixed_installment_enrollment_setup", packet_id: expected.packetId,
    agreement_id: expected.agreementId, signed_revision: expected.signedRevision } };

describe("fixed monthly setup authorization binding", () => {
  it("accepts a saved card on the expected account, checkout, and signed revision", () => {
    expect(verifyFixedInstallmentSetup(expected, evidence)).toEqual({ paymentMethodId: "pm_right" });
  });
  it.each<Partial<MonthlySetupEvidence>>([
    { livemode: true }, { account: "acct_other" }, { sessionId: "cs_old" },
    { sessionMode: "payment" }, { sessionStatus: "open" }, { sessionSetupIntentId: "seti_stale" },
    { intentUsage: "on_session" }, { intentStatus: "requires_action" },
    { intentCustomerId: "cus_other" }, { paymentMethodCustomerId: "cus_other" },
    { paymentMethodType: "us_bank_account" }, { intentPaymentMethodId: "pm_other" },
    { metadata: { ...evidence.metadata, signed_revision: "revision1" } },
    { metadata: { ...evidence.metadata, homeatlas_operation: "membership_enrollment_setup" } },
  ])("rejects mismatched provider evidence: %j", changes => {
    expect(() => verifyFixedInstallmentSetup(expected, { ...evidence, ...changes })).toThrow("does not match");
  });
  it("rejects unsigned agreements", () => {
    expect(() => verifyFixedInstallmentSetup({ ...expected, signedAt: "" }, evidence)).toThrow("does not match");
  });
});
