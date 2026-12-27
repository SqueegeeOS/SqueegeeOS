import { createHash } from "node:crypto";
import type { EnrollmentDocumentSnapshot } from "./types";
import { monthlyInstallments } from "./monthly-installments";
import { buildMonthlyCardSetupRequest } from "./monthly-card-setup-request";
import { verifyFixedInstallmentSetup, type MonthlySetupEvidence } from "./fixed-installment-setup-binding";

type Terms = NonNullable<NonNullable<EnrollmentDocumentSnapshot["payment"]>["fixedInstallments"]>;
type Payment = Terms["payments"][number];
type Receipt = { revision: string; retainedDocumentSha256: string; deliveredAt: string };
type RenewalNotice = { renewalDate: string; revision: string; deliveredAt: string; directCancellationUrl: string; noticeSha256?: string };

export type CapturedInstallment = { paymentIntentId: string; chargeId: string; cardId: string };

export type MonthlyTermEvent =
  | { kind: "reserved"; date: string; requestSha256: string; key: string; at: string }
  | { kind: "dispatching"; date: string; at: string }
  | { kind: "bound"; date: string; scheduleId: string; at: string }
  | { kind: "review"; date: string; at: string }
  | { kind: "suppressed"; date: string; at: string }
  | { kind: "invoice"; date: string; dueDate: string; invoiceId: string; status: "draft" | "open" | "paid"; amountCents: number; captured?: CapturedInstallment; at: string }
  | { kind: "renewal_cancel_dispatch"; date: string; scheduleId: string; key: string; at: string }
  | { kind: "renewal_cancel_confirmed"; date: string; scheduleId: string; effectiveAt: string; at: string }
  | { kind: "invoice_adjustment_review"; date: string; dueDate: string; invoiceId: string; chargeId: string; refundedCents: number; creditNotesCents: number; disputed: boolean; at: string };

export type MonthlyEnrollment = {
  packetId: string;
  agreementId: string;
  snapshot: EnrollmentDocumentSnapshot;
  signedRevision: string;
  signedAt: string;
  renewalConsentAt: string | null;
  customerId: string;
  accountId: string;
  livemode: boolean;
  receipt: Receipt | null;
  checkoutSessionId: string | null;
  /** Durable authorization of one setup-only Checkout creation. Immutable once set. */
  checkoutReservation?: { requestSha256: string; idempotencyKey: string; reservedAt: string; configurationId: string };
  savedPaymentMethodId: string | null;
  renewalOffAt: string | null;
  renewalNotices: RenewalNotice[];
  /** Last authorized term start, not evidence of collected payment. */
  authorizedTermStarts: string[];
  /** Append-only provider evidence; no credit is inferred from a schedule. */
  termEvents?: MonthlyTermEvent[];
};

function canonicalJson(input: unknown): string {
  if (Array.isArray(input)) return `[${input.map(canonicalJson).join(",")}]`;
  if (input && typeof input === "object") {
    return `{${Object.entries(input).filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key,value]) => `${JSON.stringify(key)}:${canonicalJson(value)}`).join(",")}}`;
  }
  return JSON.stringify(input);
}
export function monthlySnapshotRevision(snapshot: EnrollmentDocumentSnapshot): string {
  return createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
}
function validTime(value: string | null, now: Date): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && Date.parse(value) <= now.getTime();
}
function localDate(value: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}
function dateDistance(start: string, end: string): number {
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
}
export function checkTerms(record: MonthlyEnrollment, now: Date): Terms {
  const terms = record.snapshot.payment?.fixedInstallments;
  if (record.signedRevision !== monthlySnapshotRevision(record.snapshot) || !validTime(record.signedAt, now) ||
      !record.packetId || !record.agreementId || !terms || record.snapshot.payment?.rail !== "stripe_card" ||
      record.snapshot.disclosures.salesContext !== "remote" || terms.timezone !== "America/Los_Angeles" || terms.payments.length !== 12) {
    throw new Error("Monthly enrollment is not bound to an immutable signed agreement.");
  }
  if (terms.version === "manual-monthly-card-save-v1") throw new Error("Manual monthly card-save enrollment cannot authorize automatic billing.");
  const total = terms.payments.reduce((sum, p) => sum + p.amountCents, 0);
  const expected = monthlyInstallments(total, terms.payments[0]?.date);
  if (terms.payments.some((p, i) => p.amountCents < 50 || p.amountCents !== expected[i]?.amountCents || p.date !== expected[i]?.date)) {
    throw new Error("Invalid immutable payment schedule.");
  }
  if (terms.version === "annual-monthly-renewal-v1") {
    const first = terms.payments[0]!.date;
    const renewal = `${Number(first.slice(0, 4)) + 1}${first.slice(4)}`;
    if (!terms.autoRenew || terms.renewalTermMonths !== 12 || !first.endsWith("-01") || terms.firstRenewalDate !== renewal ||
        record.renewalConsentAt !== record.signedAt) throw new Error("Missing affirmative annual renewal consent.");
  } else if (terms.version !== "fixed-12-installments-v1" || terms.autoRenew !== false || record.renewalConsentAt !== null) {
    throw new Error("Invalid fixed installment term.");
  }
  return terms;
}

/** Only card setup/reconciliation can accept an undated, manual-only contract. */
function checkCardSaveTerms(record: MonthlyEnrollment, now: Date): Terms {
  const terms=record.snapshot.payment?.fixedInstallments;
  if(terms?.version!=="manual-monthly-card-save-v1") return checkTerms(record,now);
  if(record.signedRevision!==monthlySnapshotRevision(record.snapshot) || !validTime(record.signedAt,now) ||
     !record.packetId || !record.agreementId || record.snapshot.payment?.rail!=="stripe_card" ||
     record.snapshot.disclosures.salesContext!=="remote" || record.renewalConsentAt!==record.signedAt ||
     record.authorizedTermStarts.length || record.termEvents?.length) throw new Error("Manual card save requires signed, unscheduled terms.");
  return terms;
}

/** Internal state transition only. The route must load the immutable signed document and use a durable compare-and-swap store. */
export function monthlyCardSetupForSignedRecord(record: MonthlyEnrollment, token: string, origin: string, now: Date) {
  const terms = checkCardSaveTerms(record, now);
  if (record.checkoutSessionId || record.savedPaymentMethodId) throw new Error("Card setup already exists; reconcile it before creating another session.");
  return buildMonthlyCardSetupRequest({ terms, agreement: {
    packetId: record.packetId, agreementId: record.agreementId, signedRevision: record.signedRevision,
    consentedRevision: record.signedRevision, signedAt: record.signedAt,
    autoRenewConsentAt: record.renewalConsentAt ?? undefined, stripeCustomerId: record.customerId,
  }, enrollmentToken: token, origin, now });
}

/** Reconciliation is setup-only. Return a record update, never change defaults or charge a card. */
export function reconcileMonthlyCardEvidence(record: MonthlyEnrollment, evidence: MonthlySetupEvidence, now: Date): MonthlyEnrollment {
  checkCardSaveTerms(record, now);
  if (!record.checkoutSessionId) throw new Error("No current monthly Checkout binding.");
  const saved = verifyFixedInstallmentSetup({ account: record.accountId, livemode: record.livemode,
    packetId: record.packetId, agreementId: record.agreementId, signedRevision: record.signedRevision,
    signedAt: record.signedAt, sessionId: record.checkoutSessionId, customerId: record.customerId,
  }, evidence);
  if (record.savedPaymentMethodId && record.savedPaymentMethodId !== saved.paymentMethodId) throw new Error("Card replacement requires a separate verified flow.");
  return { ...record, savedPaymentMethodId: saved.paymentMethodId };
}

/** Customer opt-out must be persisted before acknowledging it. Existing term dates remain untouched. */
export function turnOffMonthlyRenewal(record: MonthlyEnrollment, now: Date): MonthlyEnrollment {
  const terms = checkTerms(record, now);
  if (terms.version !== "annual-monthly-renewal-v1") return record;
  return { ...record, renewalOffAt: record.renewalOffAt ?? now.toISOString() };
}

function noticeOk(record: MonthlyEnrollment, firstDate: string, now: Date): boolean {
  return record.renewalNotices.some(notice => {
    let url: URL;
    try { url = new URL(notice.directCancellationUrl); } catch { return false; }
    const segments=url.pathname.split("/");
    if (url.origin !== "https://www.squeegeeking.net" || url.search || url.hash || url.username || url.password ||
        segments.length!==4 || segments[1]!=="monthly-renewal" || segments[2]!==record.agreementId ||
        !/^[A-Za-z0-9_-]{1,24}\.[A-Za-z0-9_-]{43}$/.test(segments[3]!) ||
        !notice.noticeSha256 || !/^[a-f0-9]{64}$/.test(notice.noticeSha256)) return false;
    if (!validTime(notice.deliveredAt, now) || notice.revision !== record.signedRevision || notice.renewalDate !== firstDate) return false;
    const days = dateDistance(localDate(new Date(notice.deliveredAt)), firstDate);
    return days >= 15 && days <= 45;
  });
}

type RenewalDecision = { kind: "not_due" | "opted_out" | "already_authorized" | "needs_attention" } |
  { kind: "authorize_term"; termStart: string; installments: Payment[]; idempotencyKey: string };

/** Local renewal decision only: it cannot create an invoice. A production implementation must atomically
 * claim the term and re-check opt-out under the same lock before any provider request. Missed dates are not backdated. */
export function evaluateMonthlyRenewal(record: MonthlyEnrollment, termStart: string, now: Date): RenewalDecision {
  const terms = checkTerms(record, now);
  if (terms.version !== "annual-monthly-renewal-v1") return {kind:"not_due"};
  if (record.authorizedTermStarts.includes(termStart)) return {kind:"already_authorized"};
  if (record.renewalOffAt) return {kind:"opted_out"};
  const lastStart = record.authorizedTermStarts.at(-1) ?? terms.payments[0]!.date;
  const expected = `${Number(lastStart.slice(0,4)) + 1}${lastStart.slice(4)}`;
  if (termStart !== expected || termStart < terms.firstRenewalDate || localDate(now) < termStart) return {kind:"not_due"};
  if (localDate(now) > termStart || !record.savedPaymentMethodId || !record.receipt ||
      record.receipt.revision !== record.signedRevision || !/^[a-f0-9]{64}$/.test(record.receipt.retainedDocumentSha256) ||
      !validTime(record.receipt.deliveredAt, now) || Date.parse(record.receipt.deliveredAt) < Date.parse(record.signedAt) ||
      !noticeOk(record, termStart, now)) return {kind:"needs_attention"};
  const total = terms.payments.reduce((sum, p) => sum + p.amountCents, 0);
  return {kind:"authorize_term", termStart,
    installments: monthlyInstallments(total, termStart).map(p => ({date:p.date!, amountCents:p.amountCents})),
    idempotencyKey:`homeatlas:monthly-renewal:${record.agreementId}:${termStart}`};
}

export interface MonthlyRenewalStore {
  /** One database transaction locks the agreement, loads current state and saves the returned state.
   * A production adapter must not return a decision before that transaction commits. */
  withLockedRecord<T>(agreementId: string, transition: (record: MonthlyEnrollment) => { record: MonthlyEnrollment; result: T }): Promise<T>;
}

/** Reserve a single term for a future verified provider operation. No payment is initiated here.
 * Do not wire a payment provider until opt-out races and uncertain provider responses are reconciled. */
export function reserveMonthlyRenewalOnce(store: MonthlyRenewalStore, agreementId: string, termStart: string, now: Date): Promise<RenewalDecision> {
  return store.withLockedRecord(agreementId, record => {
    if (record.agreementId !== agreementId) throw new Error("Agreement mismatch.");
    const decision = evaluateMonthlyRenewal(record, termStart, now);
    return { result: decision, record: decision.kind === "authorize_term" ? {
      ...record, authorizedTermStarts: [...record.authorizedTermStarts, termStart],
    } : record };
  });
}

export function persistMonthlyRenewalOptOut(store: MonthlyRenewalStore, agreementId: string, now: Date): Promise<{ renewalOffAt: string | null }> {
  return store.withLockedRecord(agreementId, record => {
    if (record.agreementId !== agreementId) throw new Error("Agreement mismatch.");
    const updated = turnOffMonthlyRenewal(record, now);
    return { record: updated, result: { renewalOffAt: updated.renewalOffAt } };
  });
}
