import { expect, it } from "vitest";
import { freezeFixedInstallments } from "./fixed-installment-contract";
import type { EnrollmentDocumentSnapshot } from "./types";
import { monthlySnapshotRevision, monthlyCardSetupForSignedRecord, reconcileMonthlyCardEvidence,
  evaluateMonthlyRenewal, persistMonthlyRenewalOptOut, reserveMonthlyRenewalOnce,
  type MonthlyEnrollment, type MonthlyRenewalStore } from "./monthly-enrollment-lifecycle";
import type { MonthlySetupEvidence } from "./fixed-installment-setup-binding";

const consentDate = "2026-12-22T18:00:00Z";
const signed = new Date(consentDate);
const fixture = {
  schemaVersion: 2, presentationId: "test-presentation",
  customer: { name: "Test fixture" }, property: { fullAddress: "Test address" },
  plan: { visitsPerYear: 4, annualizedValueCents: 226000, visits: [63000,56500,50000,56500].map(priceCents => ({priceCents})) },
  payment: {rail:"stripe_card", arrangementSummary:"Original"}, disclosures:{salesContext:"remote"},
} as EnrollmentDocumentSnapshot;
const snapshot = freezeFixedInstallments(fixture, "2027-01-01", signed, 232780, true);
const revision = monthlySnapshotRevision(snapshot);
const newRecord = (): MonthlyEnrollment => ({
  packetId:"packet",agreementId:"agreement",snapshot:structuredClone(snapshot),signedRevision:revision,
  signedAt:consentDate, renewalConsentAt:consentDate, customerId:"cus_Test123",accountId:"acct_Test123",livemode:false,
  receipt:null, checkoutSessionId:null,savedPaymentMethodId:null,renewalOffAt:null,renewalNotices:[],authorizedTermStarts:[],
});
const ready = (): MonthlyEnrollment => ({...newRecord(),checkoutSessionId:"cs_test",savedPaymentMethodId:"pm_test",
  receipt:{revision,retainedDocumentSha256:"a".repeat(64),deliveredAt:"2026-12-22T18:01:00Z"},
  renewalNotices:[{revision,renewalDate:"2028-01-01",deliveredAt:"2027-12-01T18:00:00Z",directCancellationUrl:"https://www.squeegeeking.net/monthly-renewal/agreement/key."+"x".repeat(43),noticeSha256:"d".repeat(64)}],
});
const rollover = new Date("2028-01-01T08:00:00Z");

function mockStore(start: MonthlyEnrollment) {
  let current = start;
  let lock = Promise.resolve();
  const store: MonthlyRenewalStore = { withLockedRecord<T>(id: string, fn: (row: MonthlyEnrollment) => {record: MonthlyEnrollment;result:T}) {
    const result = lock.then(() => { if(current.agreementId!==id) throw new Error("no row"); const next=fn(current); current=next.record; return next.result; });
    lock=result.then(()=>undefined,()=>undefined); return result;
  }};
  return {store, get:()=>current};
}

it("requests setup only from the immutable signed and consented record", () => {
  const r = newRecord();
  const request = monthlyCardSetupForSignedRecord(r,"test_opaque_token_only_nondurable","https://www.squeegeeking.net", signed);
  expect(request.mode).toBe("setup");
  expect(request).not.toHaveProperty("subscription_data");
  expect(request).not.toHaveProperty("payment_intent_data");
  expect(()=>monthlyCardSetupForSignedRecord({...r,renewalConsentAt:null},"test_opaque_token_only_nondurable","https://www.squeegeeking.net",signed)).toThrow(/renewal consent/);
  r.snapshot.plan.visits[0]!.priceCents=1;
  expect(()=>monthlyCardSetupForSignedRecord(r,"test_opaque_token_only_nondurable","https://www.squeegeeking.net",signed)).toThrow(/immutable/);
});
it("accepts fresh matching card evidence without activating or charging", () => {
  const r = {...newRecord(),checkoutSessionId:"cs_test"};
  const e: MonthlySetupEvidence = { account:r.accountId,livemode:false,sessionId:"cs_test",sessionMode:"setup",sessionStatus:"complete",sessionSetupIntentId:"seti_test",sessionCustomerId:r.customerId,intentId:"seti_test",intentStatus:"succeeded",intentUsage:"off_session",intentCustomerId:r.customerId,intentPaymentMethodId:"pm_test",paymentMethodId:"pm_test",paymentMethodCustomerId:r.customerId,paymentMethodType:"card",metadata:{homeatlas_operation:"fixed_installment_enrollment_setup",packet_id:r.packetId,agreement_id:r.agreementId,signed_revision:revision} };
  expect(reconcileMonthlyCardEvidence(r,e,signed)).toEqual({...r,savedPaymentMethodId:"pm_test"});
  expect(()=>reconcileMonthlyCardEvidence(r,{...e,sessionId:"cs_old"},signed)).toThrow(/does not match/);
});
it("reserves the exact next term only once despite duplicate concurrent renewal events", async () => {
  const mock=mockStore(ready());
  const results=await Promise.all([reserveMonthlyRenewalOnce(mock.store,"agreement","2028-01-01",rollover),reserveMonthlyRenewalOnce(mock.store,"agreement","2028-01-01",rollover)]);
  expect(results.map(r=>r.kind).sort()).toEqual(["already_authorized","authorize_term"]);
  const decision=results.find(r=>r.kind==="authorize_term");
  if(decision?.kind!=="authorize_term") throw new Error("missing renewal");
  expect(decision.installments[0]).toEqual({date:"2028-01-01",amountCents:19398});
  expect(decision.installments.at(-1)).toEqual({date:"2028-12-01",amountCents:19402});
  expect(decision.installments.reduce((sum,p)=>sum+p.amountCents,0)).toBe(232780);
  expect(mock.get().authorizedTermStarts).toEqual(["2028-01-01"]);
});
it("records online opt-out before acknowledging it, blocks rollover, preserves original term", async () => {
  const mock=mockStore(ready());
  const receipt=await persistMonthlyRenewalOptOut(mock.store,"agreement",new Date("2027-12-31T23:00:00Z"));
  expect(receipt.renewalOffAt).toBe("2027-12-31T23:00:00.000Z");
  expect(await reserveMonthlyRenewalOnce(mock.store,"agreement","2028-01-01",rollover)).toEqual({kind:"opted_out"});
  expect(mock.get().authorizedTermStarts).toEqual([]);
  expect(mock.get().snapshot).toEqual(snapshot);
});
it("fails closed on missing or late notice, acknowledgment, card, missed day, or wrong renewal date", () => {
  for (const r of [{...ready(),renewalNotices:[]}, {...ready(),receipt:null}, {...ready(),savedPaymentMethodId:null}, {...ready(),renewalNotices:[{...ready().renewalNotices[0]!,deliveredAt:"2027-12-31T18:00:00Z"}]}]) {
    expect(evaluateMonthlyRenewal(r,"2028-01-01",rollover)).toEqual({kind:"needs_attention"});
  }
  expect(evaluateMonthlyRenewal(ready(),"2028-01-01",new Date("2028-01-02T08:00:00Z"))).toEqual({kind:"needs_attention"});
  expect(evaluateMonthlyRenewal(ready(),"2029-01-01",rollover)).toEqual({kind:"not_due"});
});
