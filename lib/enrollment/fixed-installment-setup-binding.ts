/** Inputs are derived from a verified event and fresh Stripe reads, not from the success page. */
export interface MonthlySetupEvidence {
  account: string;
  livemode: boolean;
  sessionId: string;
  sessionMode: string;
  sessionStatus: string;
  sessionSetupIntentId: string | null;
  sessionCustomerId: string | null;
  intentId: string;
  intentStatus: string;
  intentUsage: string | null;
  intentCustomerId: string | null;
  intentPaymentMethodId: string | null;
  paymentMethodId: string;
  paymentMethodCustomerId: string | null;
  paymentMethodType: string;
  metadata: Record<string, string | undefined>;
}

/** Server-side expected values from the signed agreement and current saved Checkout binding. */
export interface MonthlySetupAuthorization {
  account: string;
  livemode: boolean;
  packetId: string;
  agreementId: string;
  signedRevision: string;
  signedAt: string;
  sessionId: string;
  customerId: string;
}

export function verifyFixedInstallmentSetup(
  expected: MonthlySetupAuthorization, observed: MonthlySetupEvidence,
): { paymentMethodId: string } {
  if (
    ![expected.account, expected.packetId, expected.agreementId, expected.signedRevision,
      expected.sessionId, expected.customerId, observed.intentId, observed.paymentMethodId].every(Boolean) ||
    !Number.isFinite(Date.parse(expected.signedAt)) ||
    expected.account !== observed.account || expected.livemode !== observed.livemode ||
    expected.sessionId !== observed.sessionId || observed.sessionMode !== "setup" ||
    observed.sessionStatus !== "complete" || observed.sessionSetupIntentId !== observed.intentId ||
    observed.sessionCustomerId !== expected.customerId || observed.intentCustomerId !== expected.customerId ||
    observed.paymentMethodCustomerId !== expected.customerId || observed.paymentMethodType !== "card" ||
    observed.intentPaymentMethodId !== observed.paymentMethodId ||
    observed.intentStatus !== "succeeded" || observed.intentUsage !== "off_session" ||
    observed.metadata.homeatlas_operation !== "fixed_installment_enrollment_setup" ||
    observed.metadata.packet_id !== expected.packetId ||
    observed.metadata.agreement_id !== expected.agreementId ||
    observed.metadata.signed_revision !== expected.signedRevision
  ) throw new Error("Stripe setup does not match the current signed monthly agreement.");
  return { paymentMethodId: observed.paymentMethodId };
}
