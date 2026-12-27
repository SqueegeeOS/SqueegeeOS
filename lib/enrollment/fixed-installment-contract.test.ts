import { expect, it } from "vitest";
import { freezeFixedInstallments, isUnreleasedFixedInstallmentSnapshot } from "./fixed-installment-contract";
import { enrollmentAgreementPdfInput } from "./agreement-pdf-input";
import { buildPublicEnrollmentAgreementSummary } from "./public-agreement-summary";
import type { EnrollmentDocumentSnapshot } from "./types";

const snapshot = {
  schemaVersion: 2,
  customer: { name: "Test Fixture" },
  property: { fullAddress: "Test Property" },
  plan: {
    tier: "quarterly", tierLabel: "Quarterly", visitsPerYear: 4, annualizedValueCents: 226000,
    recurringVisitPriceCents: 56500,
    visits: [63000, 56500, 50000, 56500].map((priceCents, i) => ({
      label: `Visit ${i + 1}`, timing: "Quarterly", priceCents, notes: "Itemized roof scope",
    })),
  },
  payment: { rail: "stripe_card", arrangementSummary: "Original" },
  disclosures: { salesContext: "remote", renewalSummary: "Continues", billingConsent: "First of service month" },
} as EnrollmentDocumentSnapshot;
const now = new Date("2026-12-22T02:00:00Z"); // Dec 21 Pacific

it("freezes exact dates/amounts including the short month and final remainder, without altering the draft", () => {
  const packet = freezeFixedInstallments(snapshot, "2027-01-31", now);
  const terms = packet.payment!.fixedInstallments!;
  expect(terms).toMatchObject({ version: "fixed-12-installments-v1", timezone: "America/Los_Angeles", autoRenew: false });
  expect(terms.payments).toHaveLength(12);
  expect(terms.payments.slice(0, 11).every((payment) => payment.amountCents === 18833)).toBe(true);
  expect(terms.payments[1]).toEqual({ date: "2027-02-28", amountCents: 18833 });
  expect(terms.payments[2]!.date).toBe("2027-03-31");
  expect(terms.payments[11]).toEqual({ date: "2027-12-31", amountCents: 18837 });
  expect(terms.payments.reduce((n,p) => n + p.amountCents, 0)).toBe(226000);
  expect(packet.disclosures.renewalSummary).toMatch(/No automatic renewal/);
  expect(packet.disclosures.billingSummary).toMatch(/no card surcharge/i);
  expect(packet.disclosures.billingSummary).toMatch(/saving a card do not themselves trigger a payment/i);
  expect(snapshot.payment?.fixedInstallments).toBeUndefined();
  expect(isUnreleasedFixedInstallmentSnapshot(packet)).toBe(true);
  expect(isUnreleasedFixedInstallmentSnapshot(snapshot)).toBe(false);
  expect(enrollmentAgreementPdfInput(packet).enrollmentDisclosures?.installmentSchedule).toEqual(terms.payments);
  const view = buildPublicEnrollmentAgreementSummary(packet, "stripe_card");
  expect(view.fixedInstallments?.payments).toEqual(terms.payments);
  expect(view.visits[0]!.notes).toBe("Itemized roof scope");
});

it("requires a real future Pacific date and correct per-visit total", () => {
  for (const date of [undefined, null, "", "2026-12-21", "2027-02-30"]) {
    expect(() => freezeFixedInstallments(snapshot, date, now)).toThrow();
  }
  expect(() => freezeFixedInstallments({...snapshot, plan: {...snapshot.plan, annualizedValueCents: 225000}}, "2027-01-31", now)).toThrow(/add up/);
  expect(() => freezeFixedInstallments({...snapshot, payment: {rail: "manual_cash_check", arrangementSummary: ""}}, "2027-01-31", now)).toThrow(/secure card setup/);
});

it("preserves visit itemization while displaying and charging only the approved all-in price", () => {
  const packet = freezeFixedInstallments(snapshot, "2027-01-01", now, 232780);
  const terms = packet.payment!.fixedInstallments!;
  expect(terms.payments.slice(0, 11).map(payment => payment.amountCents)).toEqual(Array(11).fill(19398));
  expect(terms.payments[11]).toEqual({ date: "2027-12-01", amountCents: 19402 });
  expect(packet.plan.annualizedValueCents).toBe(226000);
  expect(buildPublicEnrollmentAgreementSummary(packet, "stripe_card").annualTotalCents).toBe(232780);
  expect(enrollmentAgreementPdfInput(packet).annualPrice).toBe(2327.8);
  expect(packet.disclosures.billingSummary).toContain("There is no card surcharge.");
  expect(() => freezeFixedInstallments(snapshot, "2027-01-01", now, 190000)).toThrow(/all-in plan price/);
});

it("keeps annual renewal separate from the existing service-month and fixed-term setup", () => {
  const packet = freezeFixedInstallments(snapshot, "2027-01-01", now, 232780, true);
  expect(packet.payment!.fixedInstallments).toMatchObject({
    version: "annual-monthly-renewal-v1", autoRenew: true,
    firstRenewalDate: "2028-01-01", renewalTermMonths: 12,
  });
  expect(isUnreleasedFixedInstallmentSnapshot(packet)).toBe(true);
  const summary = buildPublicEnrollmentAgreementSummary(packet, "stripe_card");
  expect(summary.fixedInstallments?.renewalSummary).toMatch(/2028-01-01.*\$2,327\.80/);
  expect(summary.fixedInstallments?.billingConsent).not.toMatch(/does not include.*renewal/);
  expect(enrollmentAgreementPdfInput(packet).enrollmentDisclosures?.renewalSummary).toBe(summary.fixedInstallments?.renewalSummary);
  expect(packet.disclosures.cancellationSummary).toMatch(/verify the direct online cancellation/);
  expect(() => freezeFixedInstallments(snapshot, "2027-01-31", now, 232780, true)).toThrow(/first of the month/);
});

it("makes the manual-only terms clear in the invitation, public summary, and PDF", async()=>{
  const {freezeManualMonthlyCardSave}=await import("./fixed-installment-contract");
  const {buildSignatureInvitationEmail}=await import("./signature-invitation-email");
  const manual=freezeManualMonthlyCardSave({...snapshot,customer:{...snapshot.customer,email:"fixture@example.com"},plan:{...snapshot.plan,summary:"Fixture scope"}},232780);
  expect(isUnreleasedFixedInstallmentSnapshot(manual)).toBe(true);
  const view=buildPublicEnrollmentAgreementSummary(manual,"stripe_card");
  expect(view.annualTotalCents).toBe(232780);
  expect(view.fixedInstallments?.payments[0]).toEqual({date:null,amountCents:19398});
  expect(view.paymentSummary).toMatch(/no payment or subscription created/i);
  expect(enrollmentAgreementPdfInput(manual).enrollmentDisclosures?.installmentSchedule).toBeUndefined();
  expect(enrollmentAgreementPdfInput(manual).annualPrice).toBe(2327.80);
  expect(enrollmentAgreementPdfInput(manual).propertyName).toBe(manual.property.fullAddress);
  const email=buildSignatureInvitationEmail({snapshot:manual,enrollmentUrl:"https://www.squeegeeking.net/enroll/synthetic-fixture"});
  expect(email.text).toContain("$2,327.80");
  expect(email.text).toContain("$193.98");
  expect(email.text).toContain("$194.02");
  expect(email.text).not.toContain("base annual plan");
});
