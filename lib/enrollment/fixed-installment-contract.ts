import { monthlyInstallments, previewMonthlyInstallments } from "./monthly-installments";
import type { EnrollmentDocumentSnapshot } from "./types";

const timezone = "America/Los_Angeles";
const todayInPaymentZone = new Intl.DateTimeFormat("en", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
});
function localIsoDate(now: Date) {
  const parts = Object.fromEntries(todayInPaymentZone.formatToParts(now).map(({type, value}) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function freezeFixedInstallments(
  snapshot: EnrollmentDocumentSnapshot, firstChargeDate: unknown, now = new Date(),
  approvedPlanPriceCents = snapshot.plan.annualizedValueCents,
  annualRenewal = false,
): EnrollmentDocumentSnapshot {
  if (snapshot.payment?.rail !== "stripe_card" || snapshot.disclosures.salesContext !== "remote") {
    throw new Error("This monthly draft requires a remote agreement with secure card setup.");
  }
  if (
    snapshot.plan.visits.length !== snapshot.plan.visitsPerYear ||
    snapshot.plan.visits.reduce((sum, visit) => sum + visit.priceCents, 0) !== snapshot.plan.annualizedValueCents
  ) throw new Error("The service visit prices must add up to the annual plan total.");
  if (!Number.isSafeInteger(approvedPlanPriceCents) || approvedPlanPriceCents < snapshot.plan.annualizedValueCents) {
    throw new Error("Enter a valid all-in plan price at least equal to the itemized service subtotal.");
  }
  const payments = monthlyInstallments(approvedPlanPriceCents, firstChargeDate).map((payment) => {
    if (payment.date === null) throw new Error("Choose a first monthly payment date.");
    return { date: payment.date, amountCents: payment.amountCents };
  });
  if (payments[0]!.date <= localIsoDate(now)) throw new Error("Choose a future first monthly payment date.");
  const nextYear = Number(payments[0]!.date.slice(0, 4)) + 1;
  const firstRenewalDate = `${nextYear}${payments[0]!.date.slice(4)}`;
  if (annualRenewal && !payments[0]!.date.endsWith("-01")) {
    throw new Error("Annual renewal previews require payments on the first of the month.");
  }
  const dollars = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  const priceSummary = approvedPlanPriceCents === snapshot.plan.annualizedValueCents ? "" :
    `The itemized service subtotal is ${dollars(snapshot.plan.annualizedValueCents)}. The complete first-term plan price is ${dollars(approvedPlanPriceCents)}. `;
  const billingSummary = priceSummary + "This fixed first term is paid in 12 monthly installments on the dates and in the amounts listed below (Pacific time). The visit prices describe services and are not additional charges. There is no card surcharge. Signing and saving a card do not themselves trigger a payment.";
  const renewalSummary = annualRenewal
    ? `Renews automatically for another 12 months on ${firstRenewalDate} and annually thereafter unless you cancel. The same monthly schedule repeats: ${dollars(payments[0]!.amountCents)} for each of the first 11 months and ${dollars(payments[11]!.amountCents)} in month 12, totaling ${dollars(approvedPlanPriceCents)} per term.`
    : "No automatic renewal. There is no 13th charge. Any future term requires a new agreement.";
  return {
    ...snapshot,
    payment: {
      rail: "stripe_card",
      arrangementSummary: billingSummary,
      fixedInstallments: annualRenewal
        ? { version: "annual-monthly-renewal-v1", timezone, autoRenew: true, payments, firstRenewalDate, renewalTermMonths: 12 }
        : { version: "fixed-12-installments-v1", timezone, autoRenew: false, payments },
    },
    disclosures: {
      ...snapshot.disclosures,
      billingSummary,
      billingConsent: annualRenewal
        ? "I authorize the listed installments and, if I accept automatic renewal, the same monthly amounts in renewed 12-month terms. Signing or saving a card does not charge me. There are no separate visit charges or surcharges."
        : "I authorize SqueegeeKing to charge my saved card only for the 12 listed installment amounts on the indicated dates. This authorization does not include visit-month charges, surcharges, or renewal.",
      renewalSummary,
      cancellationSummary: annualRenewal
        ? "Owner preview only: verify the direct online cancellation option and advance notice before any invitation can be sent."
        : snapshot.disclosures.cancellationSummary,
      rateChangeSummary: "The scheduled amounts do not increase during this term. Any changes require separate agreement.",
    },
  };
}

/** Never let unreleased monthly terms fall through to the legacy service-month signer. */
export function isUnreleasedFixedInstallmentSnapshot(snapshot: unknown): boolean {
  if (!snapshot || typeof snapshot !== "object" || !("payment" in snapshot)) return false;
  const payment = snapshot.payment;
  return !!payment && typeof payment === "object" && Object.hasOwn(payment, "fixedInstallments");
}

/** The immutable schedule is the source of the payable price, not the service subtotal. */
export function enrollmentPayableTotalCents(snapshot: EnrollmentDocumentSnapshot): number {
  return snapshot.payment?.fixedInstallments?.payments.reduce((total, payment) => total + payment.amountCents, 0)
    ?? snapshot.plan.annualizedValueCents;
}

/** Owner preview only. Never use query values to amend a live or signed packet. */
export function readOwnerPreviewPlanPrice(value: string | null | undefined): number | undefined {
  if (value == null) return undefined;
  if (!/^\d{1,9}$/.test(value)) throw new Error("Invalid approved plan price.");
  return Number(value);
}

/** A signed service plan with undated monthly amounts. This version must NEVER
 * be accepted by automatic schedule, legacy billing or activation code. */
export function freezeManualMonthlyCardSave(snapshot: EnrollmentDocumentSnapshot, allInCents: number): EnrollmentDocumentSnapshot {
  if (snapshot.payment?.rail !== "stripe_card" || snapshot.disclosures.salesContext !== "remote") throw new Error("Remote card setup required.");
  if (snapshot.plan.visits.length !== snapshot.plan.visitsPerYear ||
      snapshot.plan.visits.reduce((sum,v)=>sum+v.priceCents,0)!==snapshot.plan.annualizedValueCents ||
      !Number.isSafeInteger(allInCents) || allInCents < snapshot.plan.annualizedValueCents || allInCents < 600) throw new Error("Invalid agreed plan price.");
  const payments=previewMonthlyInstallments(allInCents,"").map(p=>({date:"",amountCents:p.amountCents}));
  const dollars=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n/100);
  const billingSummary=`Annual plan price: ${dollars(allInCents)}, payable in 12 monthly installments: 11 of ${dollars(payments[0]!.amountCents)} and one of ${dollars(payments[11]!.amountCents)}. Service prices describe the included visits; they are not additional charges. Your first payment date and recurring schedule will be agreed separately before billing starts. There is no payment or subscription created when you sign or save your card. No separate card surcharge.`;
  return {...snapshot,payment:{rail:"stripe_card",arrangementSummary:billingSummary,
    fixedInstallments:{version:"manual-monthly-card-save-v1",timezone,autoRenew:true,payments}},
    disclosures:{...snapshot.disclosures,billingSummary,
      billingConsent:"I agree to the service scope and monthly plan price. I authorize secure storage of my card through Stripe, not a charge or subscription today. My first charge and recurring billing date require separate agreement.",
      renewalSummary:"I choose annual renewal for the proposed plan, subject to confirming my start date, renewal and cancellation terms before activation. No renewal or subscription begins by signing or saving a card.",
      cancellationSummary:"Before activation, you can withdraw your enrollment without charge by emailing thesqueegeekingllc@gmail.com. The initial term cancellation and automatic renewal terms will be confirmed before the first payment or subscription.",
      rateChangeSummary:"Any change to the agreed plan price requires separate agreement."}};
}
