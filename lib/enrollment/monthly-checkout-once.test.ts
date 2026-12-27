import {describe,expect,it,vi} from "vitest";
import type Stripe from "stripe";
import {enrollmentTokenSha256} from "./token";
import {freezeFixedInstallments} from "./fixed-installment-contract";
import {monthlySnapshotRevision,type MonthlyEnrollment,type MonthlyRenewalStore} from "./monthly-enrollment-lifecycle";
import {prepareMonthlyCheckoutOnce} from "./monthly-checkout-once";
import type {EnrollmentDocumentSnapshot} from "./types";
const now=new Date("2026-12-23T16:00:00Z");
const token="T".repeat(43);
const source={schemaVersion:2,presentationId:"fixture",customer:{name:"Synthetic"},
  plan:{visitsPerYear:4,annualizedValueCents:226000,visits:[63000,56500,50000,56500].map(priceCents=>({priceCents}))},
  payment:{rail:"stripe_card",arrangementSummary:"fixture"},disclosures:{salesContext:"remote"}} as EnrollmentDocumentSnapshot;
const snapshot=freezeFixedInstallments(source,"2027-01-01",now,232780,true);
snapshot.disclosures.cancellationSummary="Synthetic cancellation fixture";
const revision=monthlySnapshotRevision(snapshot);
function fixture() {
  let row:MonthlyEnrollment={packetId:"packet",agreementId:"agreement",signedRevision:revision,snapshot:structuredClone(snapshot),
    signedAt:now.toISOString(),renewalConsentAt:now.toISOString(),customerId:"cus_Fixture",accountId:"acct_Fixture",livemode:false,
    receipt:null,checkoutSessionId:null,savedPaymentMethodId:null,renewalOffAt:null,renewalNotices:[],authorizedTermStarts:[]};
  let lock=Promise.resolve();
  let failBind=false;
  const store:MonthlyRenewalStore={withLockedRecord<T>(id:string,fn:(r:MonthlyEnrollment)=>{record:MonthlyEnrollment;result:T}){
    const op=lock.then(()=>{
      if(id!==row.agreementId)throw new Error("no row");
      const next=fn(structuredClone(row));
      if(failBind && next.record.checkoutSessionId)throw new Error("bind unavailable");
      row=structuredClone(next.record);return next.result;
    });lock=op.then(()=>undefined,()=>undefined);return op;
  }};
  let providerSessions=0;
  const session={id:"cs_test_Fixture",mode:"setup",livemode:false,customer:"cus_Fixture",payment_intent:null,subscription:null,amount_total:null,
    client_reference_id:"packet",metadata:{homeatlas_operation:"fixed_installment_enrollment_setup",packet_id:"packet",agreement_id:"agreement",signed_revision:revision},
    payment_method_types:["card"],payment_method_configuration_details:{id:"pmc_Fixture"},status:"open",
    expires_at:Math.floor(now.getTime()/1000)+86400,url:"https://checkout.stripe.com/c/pay/fixture"};
  const created=new Map<string,Stripe.Checkout.Session>();
  const create=vi.fn(async (req:Stripe.Checkout.SessionCreateParams,opts:Stripe.RequestOptions)=>{
    expect(row.checkoutReservation?.idempotencyKey).toBe(opts.idempotencyKey);
    expect(req.mode).toBe("setup");
    expect(req.payment_method_configuration).toBe("pmc_Fixture");
    expect(req).not.toHaveProperty("payment_method_types");
    expect(req).not.toHaveProperty("line_items");
    expect(req).not.toHaveProperty("payment_intent_data");
    expect(req).not.toHaveProperty("subscription_data");
    if(!created.has(opts.idempotencyKey!)){providerSessions++;created.set(opts.idempotencyKey!,structuredClone(session) as unknown as Stripe.Checkout.Session);}
    return created.get(opts.idempotencyKey!)!;
  });
  const retrieve=vi.fn(async()=>structuredClone(session) as unknown as Stripe.Checkout.Session);
  const config=vi.fn(async()=>({id:"pmc_Fixture",active:true,livemode:false,card:{available:true}}));
  const account=vi.fn(async()=>({id:"acct_Fixture"}));
  const stripe={accounts:{retrieveCurrent:account},paymentMethodConfigurations:{retrieve:config},checkout:{sessions:{create,retrieve}}} as unknown as Parameters<typeof prepareMonthlyCheckoutOnce>[0]["stripe"];
  const input={store,stripe,agreementId:"agreement",packetId:"packet",revision,token,tokenSha256:enrollmentTokenSha256(token),
    tokenExpiresAt:"2027-01-04T00:00:00Z",origin:"https://www.squeegeeking.net",configurationId:"pmc_Fixture",now};
  return {input,create,retrieve,config,account,session,read:()=>row, count:()=>providerSessions,failBind:(x:boolean)=>{failBind=x;}};
}
describe("reserved monthly setup-only Checkout",()=>{
  it("durably binds one provider session across concurrent workers and repeat click",async()=>{
    const f=fixture();
    const results=await Promise.all([prepareMonthlyCheckoutOnce(f.input),prepareMonthlyCheckoutOnce(f.input)]);
    expect(results.map(x=>x.sessionId)).toEqual(["cs_test_Fixture","cs_test_Fixture"]);
    expect(f.count()).toBe(1);
    expect(f.read().checkoutSessionId).toBe("cs_test_Fixture");
    expect(f.read().savedPaymentMethodId).toBeNull();
    expect(f.read().authorizedTermStarts).toEqual([]);
    await prepareMonthlyCheckoutOnce(f.input);
    expect(f.retrieve).toHaveBeenCalled();
    expect(f.count()).toBe(1);
  });
  it("does not redirect on failed binding; retries with same idempotency key",async()=>{
    const f=fixture();f.failBind(true);
    await expect(prepareMonthlyCheckoutOnce(f.input)).rejects.toThrow("bind unavailable");
    const reserved=f.read().checkoutReservation;
    expect(reserved).toBeDefined();expect(f.read().checkoutSessionId).toBeNull();
    f.failBind(false);
    expect((await prepareMonthlyCheckoutOnce(f.input)).kind).toBe("redirect");
    expect(f.read().checkoutReservation).toEqual(reserved);
    expect(f.count()).toBe(1);
  });
  it("does not retry unresolved old reservations or changed signed request",async()=>{
    const f=fixture();f.failBind(true);
    await expect(prepareMonthlyCheckoutOnce(f.input)).rejects.toThrow();
    f.failBind(false);
    await expect(prepareMonthlyCheckoutOnce({...f.input,now:new Date(now.getTime()+20*3600000)})).rejects.toThrow("Old unresolved");
    await expect(prepareMonthlyCheckoutOnce({...f.input,origin:"https://squeegeeking.net"})).rejects.toThrow("changed");
    expect(f.count()).toBe(1);
  });
  it("stops invalid private token, wrong account and non-card configurations before creation",async()=>{
    const f=fixture();
    await expect(prepareMonthlyCheckoutOnce({...f.input,token:"U".repeat(43)})).rejects.toThrow("private");
    await expect(prepareMonthlyCheckoutOnce({...f.input,revision:"bad"})).rejects.toThrow("private");
    expect(f.account).not.toHaveBeenCalled();
    f.account.mockResolvedValueOnce({id:"acct_Other"});
    await expect(prepareMonthlyCheckoutOnce(f.input)).rejects.toThrow("Wrong Stripe");
    f.config.mockResolvedValueOnce({...await f.config(),us_bank_account:{available:true}} as Awaited<ReturnType<typeof f.config>>);
    await expect(prepareMonthlyCheckoutOnce(f.input)).rejects.toThrow("card-only");
    expect(f.create).not.toHaveBeenCalled();
  });
  it("rejects mismatched Stripe session and never attaches it",async()=>{
    const f=fixture();
    f.session.customer="cus_Wrong";
    await expect(prepareMonthlyCheckoutOnce(f.input)).rejects.toThrow("unexpected session");
    expect(f.read().checkoutSessionId).toBeNull();
  });
  it("returns reconciliation for a completed bound session and does not create after expiry",async()=>{
    const f=fixture();await prepareMonthlyCheckoutOnce(f.input);
    f.session.status="complete";
    expect((await prepareMonthlyCheckoutOnce(f.input)).kind).toBe("reconcile");
    f.session.status="expired";
    expect((await prepareMonthlyCheckoutOnce(f.input)).kind).toBe("needs_attention");
    expect(f.count()).toBe(1);
  });
});
