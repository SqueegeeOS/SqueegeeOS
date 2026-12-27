import type Stripe from "stripe";
import { monthlyInstallments, previewMonthlyInstallments } from "./monthly-installments";
import type { EnrollmentDocumentSnapshot } from "./types";

type Terms = NonNullable<NonNullable<EnrollmentDocumentSnapshot["payment"]>["fixedInstallments"]>;
type SignedTerms = {
  packetId: string;
  agreementId: string;
  signedRevision: string;
  consentedRevision: string;
  signedAt: string;
  autoRenewConsentAt?: string;
  stripeCustomerId: string;
};

function dateInPacific(now: Date) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Preview/builder only: callers must load signed terms from storage, not request JSON.
 * Setup Checkout does not initiate a payment, update invoice defaults, or start a subscription.
 */
export function buildMonthlyCardSetupRequest(input: {
  terms: Terms; agreement: SignedTerms; origin: string; enrollmentToken: string; now: Date;
}): Stripe.Checkout.SessionCreateParams {
  const { terms, agreement, origin, enrollmentToken, now } = input;
  if (!/^[A-Za-z0-9_-]{24,200}$/.test(enrollmentToken) ||
      !/^cus_[A-Za-z0-9]+$/.test(agreement.stripeCustomerId) ||
      ![agreement.packetId, agreement.agreementId, agreement.signedRevision].every(Boolean) ||
      agreement.consentedRevision !== agreement.signedRevision ||
      !Number.isFinite(now.getTime()) || !Number.isFinite(Date.parse(agreement.signedAt)) ||
      Date.parse(agreement.signedAt) > now.getTime()) {
    throw new Error("Card setup requires the current completed monthly agreement.");
  }
  if (terms.version === "manual-monthly-card-save-v1") {
    const total=terms.payments.reduce((sum,p)=>sum+p.amountCents,0);
    const expected=previewMonthlyInstallments(total,"");
    if (terms.timezone!=="America/Los_Angeles" || terms.payments.length!==12 ||
        terms.autoRenew!==true || agreement.autoRenewConsentAt!==agreement.signedAt ||
        terms.payments.some((p,i)=>p.date!=="" || p.amountCents!==expected[i]?.amountCents || p.amountCents<50)) {
      throw new Error("Manual monthly plan must have exact undated amounts and separate renewal consent.");
    }
  } else {
    if ((terms.version !== "fixed-12-installments-v1" && terms.version !== "annual-monthly-renewal-v1") ||
        terms.timezone !== "America/Los_Angeles" || terms.payments.length !== 12 ||
        terms.payments[0]!.date <= dateInPacific(now)) {
      throw new Error("Monthly terms must still have a future first-payment date.");
    }
    const total = terms.payments.reduce((sum, value) => sum + value.amountCents, 0);
    const expected = monthlyInstallments(total, terms.payments[0]!.date);
    if (terms.payments.some((p, i) =>
      p.date !== expected[i]!.date || p.amountCents !== expected[i]!.amountCents || p.amountCents < 50)) {
      throw new Error("Card setup is not available for an invalid monthly schedule.");
    }
    if (terms.version === "annual-monthly-renewal-v1") {
      const firstDate = terms.payments[0]!.date;
      const expectedRenewal = `${Number(firstDate.slice(0, 4)) + 1}${firstDate.slice(4)}`;
      if (!terms.autoRenew || terms.renewalTermMonths !== 12 || !firstDate.endsWith("-01") ||
          terms.firstRenewalDate !== expectedRenewal || agreement.autoRenewConsentAt !== agreement.signedAt) {
        throw new Error("Annual renewal requires affirmative consent in the signed agreement.");
      }
    } else if (terms.autoRenew !== false) {
      throw new Error("Fixed terms cannot renew automatically.");
    }
  }
  const target = new URL(origin);
  if (target.protocol !== "https:" || target.origin !== origin ||
      !["squeegeeking.net", "www.squeegeeking.net"].includes(target.hostname)) {
    throw new Error("Unrecognized enrollment origin.");
  }
  const returnUrl = `${target.origin}/enroll/${encodeURIComponent(enrollmentToken)}`;
  const metadata = {
    homeatlas_operation: "fixed_installment_enrollment_setup",
    packet_id: agreement.packetId,
    agreement_id: agreement.agreementId,
    signed_revision: agreement.signedRevision,
  };
  return {
    mode: "setup",
    currency: "usd",
    customer: agreement.stripeCustomerId,
    client_reference_id: agreement.packetId,
    metadata,
    setup_intent_data: { metadata },
    success_url: `${returnUrl}?payment=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${returnUrl}?payment=cancelled`,
  };
}
