import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { freezeFixedInstallments } from "./fixed-installment-contract";
import { monthlySnapshotRevision, persistMonthlyRenewalOptOut, reserveMonthlyRenewalOnce, type MonthlyEnrollment } from "./monthly-enrollment-lifecycle";
import { buildMonthlyCasStore, persistInitialMonthlySignature, type MonthlyRecordCasBackend } from "./monthly-enrollment-durable-store";
import { bindMonthlySetupSession,persistVerifiedMonthlySetup,persistMonthlyReceipt } from "./monthly-enrollment-verified-transitions";
import type { MonthlySetupEvidence } from "./fixed-installment-setup-binding";
import type { EnrollmentDocumentSnapshot } from "./types";

const signedAt = "2026-12-23T16:00:00Z";
const now = new Date(signedAt);
const source = {
  schemaVersion: 2, presentationId: "fixture", customer: {name:"Synthetic"},
  plan:{visitsPerYear:4, annualizedValueCents:226000, visits:[63000,56500,50000,56500].map(priceCents=>({priceCents}))},
  payment:{rail:"stripe_card", arrangementSummary:"Fixture"}, disclosures:{salesContext:"remote"}
} as EnrollmentDocumentSnapshot;
const snapshot = freezeFixedInstallments(source,"2027-01-01", now,232780,true);
const revision = monthlySnapshotRevision(snapshot);
function ready(): MonthlyEnrollment {
  return {packetId:"packet",agreementId:"agreement",snapshot:structuredClone(snapshot),signedRevision:revision,
    signedAt,renewalConsentAt:signedAt,customerId:"cus_Fixture",accountId:"acct_Fixture",livemode:false,
    receipt:{revision,retainedDocumentSha256:"c".repeat(64),deliveredAt:"2026-12-23T16:05:00Z"},
    checkoutSessionId:"cs_Fixture",savedPaymentMethodId:"pm_Fixture",renewalOffAt:null,
    renewalNotices:[{revision,renewalDate:"2028-01-01",deliveredAt:"2027-12-01T18:00:00Z",directCancellationUrl:"https://www.squeegeeking.net/monthly-renewal/agreement/key."+"x".repeat(43),noticeSha256:"d".repeat(64)}],
    authorizedTermStarts:[]};
}
type DBRow = NonNullable<Awaited<ReturnType<MonthlyRecordCasBackend["read"]>>>;
function backend(record: MonthlyEnrollment) {
  const {receipt,checkoutSessionId,savedPaymentMethodId,renewalOffAt,renewalNotices,authorizedTermStarts,...immutable_record}=record;
  let row: DBRow = {agreement_id:record.agreementId,packet_id:record.packetId,signed_revision:record.signedRevision,
    immutable_record, state:{receipt,checkoutSessionId,savedPaymentMethodId,renewalOffAt,renewalNotices,authorizedTermStarts},revision:0};
  const cas: MonthlyRecordCasBackend = {
    async read() {return structuredClone(row);},
    async compareAndSet(id,revision,state) {
      if(id!==row.agreement_id || revision!==row.revision)return false;
      row={...row,state:structuredClone(state),revision:revision+1};return true;
    }
  };
  return {cas,current:()=>row};
}
describe("durable monthly record transition",()=>{
  it("serializes two independent processes trying to reserve one renewal",async()=>{
    const {cas,current}=backend(ready());
    const results=await Promise.all([
      reserveMonthlyRenewalOnce(buildMonthlyCasStore(cas),"agreement","2028-01-01",new Date("2028-01-01T08:00:00Z")),
      reserveMonthlyRenewalOnce(buildMonthlyCasStore(cas),"agreement","2028-01-01",new Date("2028-01-01T08:00:00Z"))
    ]);
    expect(results.map(x=>x.kind).sort()).toEqual(["already_authorized","authorize_term"]);
    expect(current().state.authorizedTermStarts).toEqual(["2028-01-01"]);
  });
  it("rereads and respects a concurrently persisted opt-out before reserving",async()=>{
    const {cas,current}=backend(ready());
    const realCas=cas.compareAndSet;
    let injected=false;
    const store=buildMonthlyCasStore({...cas,async compareAndSet(id,rev,state){
      if(!injected){injected=true;await persistMonthlyRenewalOptOut(buildMonthlyCasStore(cas),id,new Date("2027-12-31T23:00:00Z"));}
      return realCas(id,rev,state);
    }});
    expect(await reserveMonthlyRenewalOnce(store,"agreement","2028-01-01",new Date("2028-01-01T08:00:00Z"))).toEqual({kind:"opted_out"});
    expect(current().state.authorizedTermStarts).toEqual([]);
  });
  it("does not erase opt-out or original agreement through a transition",async()=>{
    const {cas}=backend({...ready(),renewalOffAt:"2027-12-31T23:00:00Z"});
    const store=buildMonthlyCasStore(cas);
    await expect(store.withLockedRecord("agreement",r=>({record:{...r,renewalOffAt:null},result:"fake"}))).rejects.toThrow("overwritten");
    await expect(store.withLockedRecord("agreement",r=>{r.snapshot.plan.annualizedValueCents=1;return {record:r,result:"fake"}})).rejects.toThrow("overwritten");
  });
  it("never returns a result if persistence is unavailable or contention is exhausted",async()=>{
    const {cas}=backend(ready());
    await expect(persistMonthlyRenewalOptOut(buildMonthlyCasStore({...cas,compareAndSet:async()=>false}),"agreement",now)).rejects.toThrow("concurrently");
    await expect(persistMonthlyRenewalOptOut(buildMonthlyCasStore({...cas,compareAndSet:async()=>{throw new Error("transport")}}),"agreement",now)).rejects.toThrow("transport");
  });
  it("rejects owner preview terms and does not call the database",async()=>{
    const rpc=vi.fn();
    await expect(persistInitialMonthlySignature({supabase:{rpc} as unknown as SupabaseClient,
      record:{...ready(),receipt:null,checkoutSessionId:null,savedPaymentMethodId:null,renewalNotices:[]},
      expectedPacketTokenSha256:"a".repeat(64),presentedToken:"fixture",evidence:{signatureSha256:"b".repeat(64),pdfSha256:"c".repeat(64),signedPdfBase64:"fixture"}})).rejects.toThrow("finalized");
    expect(rpc).not.toHaveBeenCalled();
  });
});

it("persists verified setup, duplicate webhook and exact receipt separately without billing", async()=>{
  const {cas,current}=backend({...ready(),receipt:null,checkoutSessionId:null,savedPaymentMethodId:null});
  const store=buildMonthlyCasStore(cas);
  const common={store,agreementId:"agreement",revision};
  await bindMonthlySetupSession({...common,sessionId:"cs_Fixture",customerId:"cus_Fixture",accountId:"acct_Fixture",livemode:false});
  expect(current().state.checkoutSessionId).toBe("cs_Fixture");
  expect(current().state.savedPaymentMethodId).toBeNull();
  const evidence:MonthlySetupEvidence={
    account:"acct_Fixture",livemode:false,sessionId:"cs_Fixture",sessionMode:"setup",
    sessionStatus:"complete",sessionSetupIntentId:"seti_fixture",sessionCustomerId:"cus_Fixture",
    intentId:"seti_fixture",intentStatus:"succeeded",intentUsage:"off_session",intentCustomerId:"cus_Fixture",
    intentPaymentMethodId:"pm_Fixture",paymentMethodId:"pm_Fixture",paymentMethodCustomerId:"cus_Fixture",
    paymentMethodType:"card",metadata:{homeatlas_operation:"fixed_installment_enrollment_setup",packet_id:"packet",agreement_id:"agreement",signed_revision:revision}
  };
  await expect(persistVerifiedMonthlySetup({...common,evidence:{...evidence,intentCustomerId:"cus_other"},now})).rejects.toThrow();
  await Promise.all([persistVerifiedMonthlySetup({...common,evidence,now}),persistVerifiedMonthlySetup({...common,evidence,now})]);
  expect(current().state.savedPaymentMethodId).toBe("pm_Fixture");
  expect(current().state.authorizedTermStarts).toEqual([]);
  const receipt={...common,expectedDocumentSha256:"c".repeat(64),deliveredDocumentSha256:"c".repeat(64),deliveredAt:"2026-12-23T16:05:00Z",now:new Date("2026-12-23T16:06:00Z")};
  await expect(persistMonthlyReceipt({...receipt,deliveredDocumentSha256:"d".repeat(64)})).rejects.toThrow("matching signed receipt");
  await persistMonthlyReceipt(receipt);
  expect(current().state.receipt?.retainedDocumentSha256).toBe("c".repeat(64));
  expect(current().state.authorizedTermStarts).toEqual([]);
});
