import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { readVerifiedMonthlySetupEvidence } from "./monthly-setup-provider";
const expected = {account:"acct_expected",livemode:false,packetId:"packet",agreementId:"agreement",signedRevision:"revision",signedAt:"2026-12-22T01:00:00.000Z",sessionId:"cs_test_1",customerId:"cus_test"};
const metadata = {homeatlas_operation:"fixed_installment_enrollment_setup",packet_id:expected.packetId,agreement_id:expected.agreementId,signed_revision:expected.signedRevision};
const baseSession = {id:expected.sessionId,livemode:false,mode:"setup",status:"complete",payment_status:"no_payment_required",payment_intent:null,subscription:null,amount_total:null,client_reference_id:expected.packetId,customer:expected.customerId,setup_intent:"seti_test",metadata};
const baseIntent = {id:"seti_test",livemode:false,status:"succeeded",usage:"off_session",customer:expected.customerId,payment_method:"pm_test",metadata};
const baseMethod = {id:"pm_test",livemode:false,customer:expected.customerId,type:"card"};
const event = {type:"setup_intent.succeeded",livemode:false,created:Date.parse(expected.signedAt)/1000+10,data:{object:{id:"seti_test"}}} as Stripe.Event;
function fixture(change: {account?:string; session?:Record<string,unknown>; intent?:Record<string,unknown>; method?:Record<string,unknown>} = {}) {
  const stripe = {accounts:{retrieveCurrent:vi.fn(async()=>({id:change.account??expected.account}))},checkout:{sessions:{retrieve:vi.fn(async()=>({...baseSession,...change.session}))}},setupIntents:{retrieve:vi.fn(async()=>({...baseIntent,...change.intent}))},paymentMethods:{retrieve:vi.fn(async()=>({...baseMethod,...change.method}))}};
  return {stripe: stripe as unknown as Stripe, calls:stripe};
}
describe("provider-backed monthly card evidence",()=>{
  it("reads the signed checkout binding, intent and attached card without billing mutations",async()=>{
    const {stripe,calls}=fixture(); const evidence=await readVerifiedMonthlySetupEvidence({stripe,event,expected});
    expect(evidence.paymentMethodId).toBe("pm_test"); expect(calls.checkout.sessions.retrieve).toHaveBeenCalledWith(expected.sessionId);
    expect(calls.setupIntents.retrieve).toHaveBeenCalledWith("seti_test"); expect(calls.paymentMethods.retrieve).toHaveBeenCalledWith("pm_test");
  });
  it.each([
    {account:"acct_wrong"}, {session:{payment_intent:"pi_charge"}}, {session:{subscription:"sub_charge"}},
    {session:{amount_total:1}}, {session:{status:"open"}}, {session:{livemode:true}},
    {session:{setup_intent:"seti_wrong"}}, {session:{client_reference_id:"other"}},
    {session:{metadata:{...metadata,signed_revision:"old"}}}, {intent:{metadata:{...metadata,signed_revision:"old"}}},
    {intent:{livemode:true}}, {intent:{customer:"cus_other"}}, {intent:{status:"requires_action"}},
    {method:{type:"us_bank_account"}}, {method:{livemode:true}}, {method:{customer:"cus_other"}},
  ])("rejects unsafe provider evidence: %j",async change=>{
    await expect(readVerifiedMonthlySetupEvidence({stripe:fixture(change).stripe,event,expected})).rejects.toThrow();
  });
  it("rejects a different event or a prior signature before reading provider objects",async()=>{
    const {stripe,calls}=fixture();
    await expect(readVerifiedMonthlySetupEvidence({stripe,event:{...event,account:"acct_wrong"},expected})).rejects.toThrow();
    await expect(readVerifiedMonthlySetupEvidence({stripe,event:{...event,created:event.created-60},expected})).rejects.toThrow();
    expect(calls.accounts.retrieveCurrent).not.toHaveBeenCalled();
  });
});
