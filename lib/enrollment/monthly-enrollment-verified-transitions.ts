import "server-only";
import { monthlySnapshotRevision, monthlyCardSetupForSignedRecord, reconcileMonthlyCardEvidence,
  type MonthlyEnrollment, type MonthlyRenewalStore } from "./monthly-enrollment-lifecycle";
import type { MonthlySetupEvidence } from "./fixed-installment-setup-binding";

function assertRevision(record: MonthlyEnrollment, expected: string) {
  if (record.signedRevision !== expected || monthlySnapshotRevision(record.snapshot) !== expected) {
    throw new Error("Signed monthly revision changed.");
  }
}

/** Only a provider-verified setup session that matches a previously authorized
 * request may be bound. No new session is created by this transition. */
export function bindMonthlySetupSession(input: {
  store: MonthlyRenewalStore; agreementId: string; revision: string;
  sessionId: string; customerId: string; accountId: string; livemode: boolean;
}) {
  return input.store.withLockedRecord(input.agreementId, record => {
    assertRevision(record,input.revision);
    if (!/^cs_(?:test_|live_)?[A-Za-z0-9]+$/.test(input.sessionId) ||
        record.customerId !== input.customerId || record.accountId !== input.accountId ||
        record.livemode !== input.livemode ||
        (record.checkoutSessionId && record.checkoutSessionId !== input.sessionId)) {
      throw new Error("Monthly setup session does not match the signed agreement.");
    }
    return {record:{...record,checkoutSessionId:input.sessionId}, result:input.sessionId};
  });
}

/** Checkout return alone is never proof of a saved card. The evidence must
 * originate from readVerifiedMonthlySetupEvidence, not the browser body. */
export function persistVerifiedMonthlySetup(input: {
  store: MonthlyRenewalStore; agreementId: string; revision: string;
  evidence: MonthlySetupEvidence; now: Date;
}) {
  return input.store.withLockedRecord(input.agreementId, record => {
    assertRevision(record,input.revision);
    const updated=reconcileMonthlyCardEvidence(record,input.evidence,input.now);
    return {record:updated,result:{cardSaved:true}};
  });
}

/** A receipt is evidence of externally confirmed delivery of the exact retained
 * document, not merely generating a PDF. Provider delivery is not performed here. */
export function persistMonthlyReceipt(input: {
  store: MonthlyRenewalStore; agreementId: string; revision: string;
  expectedDocumentSha256: string; deliveredDocumentSha256: string; deliveredAt: string; now: Date;
}) {
  return input.store.withLockedRecord(input.agreementId, record => {
    assertRevision(record,input.revision);
    if(!/^[a-f0-9]{64}$/.test(input.expectedDocumentSha256) ||
        input.expectedDocumentSha256 !== input.deliveredDocumentSha256 ||
        !Number.isFinite(Date.parse(input.deliveredAt)) ||
        Date.parse(input.deliveredAt) < Date.parse(record.signedAt) ||
        Date.parse(input.deliveredAt) > input.now.getTime()) throw new Error("No verified matching signed receipt.");
    const receipt=record.receipt ?? {revision:input.revision,retainedDocumentSha256:input.deliveredDocumentSha256,deliveredAt:input.deliveredAt};
    if(receipt.retainedDocumentSha256!==input.deliveredDocumentSha256) throw new Error("Receipt document mismatch.");
    return {record:{...record,receipt},result:{receiptRecorded:true}};
  });
}

/** Validate the exact signed setup request, without creating Checkout. */
export function prepareBoundMonthlySetup(input: {
  record:MonthlyEnrollment; token:string; origin:string; now:Date;
}) {
  return monthlyCardSetupForSignedRecord(input.record,input.token,input.origin,input.now);
}
