import "server-only";
import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { enrollmentTokenMatches } from "./token";
import { monthlyCardSetupForSignedRecord, monthlySnapshotRevision, type MonthlyEnrollment, type MonthlyRenewalStore } from "./monthly-enrollment-lifecycle";

type SetupProvider = Pick<Stripe, "accounts" | "paymentMethodConfigurations" | "checkout">;
type Reservation = NonNullable<MonthlyEnrollment["checkoutReservation"]>;
type Inputs = {
  store: MonthlyRenewalStore; stripe: SetupProvider;
  agreementId: string; revision: string;
  /** These packet fields must come from the authoritative private server lookup, not browser JSON. */
  packetId: string; tokenSha256: string; tokenExpiresAt: string;
  token: string; origin: string; configurationId: string; now: Date;
};
type Plan = { record: MonthlyEnrollment; request: Stripe.Checkout.SessionCreateParams; reservation: Reservation };

function validateCaller(record: MonthlyEnrollment, input: Inputs) {
  if (record.agreementId !== input.agreementId || record.packetId !== input.packetId ||
      record.signedRevision !== input.revision || monthlySnapshotRevision(record.snapshot) !== input.revision ||
      !enrollmentTokenMatches(input.token,input.tokenSha256) || !(Date.parse(input.tokenExpiresAt) > input.now.getTime()) ||
      record.snapshot.disclosures.cancellationSummary.includes("Owner preview only")) {
    throw new Error("Open the current private signed monthly agreement.");
  }
}

type Excluded = NonNullable<Stripe.Checkout.SessionCreateParams["excluded_payment_method_types"]>[number];
export function manualCardOnlyExclusions(config:Stripe.PaymentMethodConfiguration):Excluded[] {
  const available=Object.entries(config).filter(([,v])=>v && typeof v==="object" && "available" in v && v.available===true).map(([k])=>k);
  if(!available.includes("card"))throw new Error("Stripe card setup is unavailable.");
  // Stripe's hosted wallet options explicitly suppress Link; Apple/Google Pay
  // are card wallets. The actual returned session and resulting payment method
  // must still pass strict card-only verification.
  const wallets=new Set(["card","apple_pay","google_pay","link"]);
  const allowed=new Set<string>(["acss_debit","affirm","afterpay_clearpay","alipay","alma","amazon_pay","au_becs_debit","bacs_debit","bancontact","billie","bizum","blik","boleto","capchase_pay","cashapp","crypto","customer_balance","demo_pay","eps","fpx","gcash","giropay","gopay","grabpay","id_bank_transfer","ideal","kakao_pay","klarna","konbini","kr_card","kr_market","kriya","mb_way","mobilepay","momo","mondu","multibanco","naver_pay","netbanking","ng_bank","ng_bank_transfer","ng_card","ng_market","ng_wallet","nz_bank_account","oxxo","p24","pay_by_bank","payco","paynow","paypal","paypay","payto","pix","promptpay","qris","rechnung","revolut_pay","samsung_pay","satispay","scalapay","sepa_debit","sequra","shopeepay","sofort","south_korea_market","sunbit","swish","touch_n_go","truemoney","twint","upi","us_bank_account","vipps","wechat_pay","wero","zip"]);
  const excluded=available.filter(k=>!wallets.has(k)).sort();
  if(excluded.some(k=>!allowed.has(k)))throw new Error("Unrecognized Stripe payment method; review configuration.");
  return excluded as Excluded[];
}
function requestFor(record: MonthlyEnrollment,input:Inputs,config:Stripe.PaymentMethodConfiguration) {
  const manual=record.snapshot.payment?.fixedInstallments?.version==="manual-monthly-card-save-v1";
  const excluded=manual?manualCardOnlyExclusions(config):[];
  return {...monthlyCardSetupForSignedRecord({...record,checkoutSessionId:null,savedPaymentMethodId:null},input.token,input.origin,input.now),
    payment_method_configuration: config.id,
    ...(manual?{wallet_options:{link:{display:"never" as const}},...(excluded.length?{excluded_payment_method_types:excluded}:{}),integration_identifier:"manual-monthly-card-save-aqkmtvds"}:{})};
}
const digest=(request:Stripe.Checkout.SessionCreateParams)=>createHash("sha256").update(JSON.stringify(request)).digest("hex");
const objectId=(value: string | {id:string} | null)=>typeof value==="string"?value:value?.id;
function verifySession(session:Stripe.Checkout.Session,plan:Plan) {
  const {record,reservation}=plan;
  const manual=record.snapshot.payment?.fixedInstallments?.version==="manual-monthly-card-save-v1";
  const allowedMethods=session.payment_method_types.includes("card") && (manual
    ? session.payment_method_types.every(t=>t==="card" || t==="link") &&
      session.wallet_options?.link?.display==="never"
    : session.payment_method_types.length===1 && session.payment_method_types[0]==="card");
  if (!/^cs_(?:test_|live_)?[A-Za-z0-9]+$/.test(session.id) ||
      session.mode!=="setup" || session.livemode!==record.livemode || objectId(session.customer)!==record.customerId ||
      session.payment_intent!==null || session.subscription!==null || session.amount_total!==null ||
      session.client_reference_id!==record.packetId || session.metadata?.homeatlas_operation!=="fixed_installment_enrollment_setup" ||
      session.metadata?.packet_id!==record.packetId || session.metadata?.agreement_id!==record.agreementId ||
      session.metadata?.signed_revision!==record.signedRevision ||
      session.payment_method_configuration_details?.id!==reservation.configurationId ||
      !allowedMethods) {
    throw new Error("Stripe returned an unexpected session; do not redirect or create another.");
  }
}
function resultFor(session:Stripe.Checkout.Session,input:Inputs) {
  if (session.status==="complete") return {kind:"reconcile" as const,sessionId:session.id};
  if (session.status!=="open" || session.expires_at*1000<=input.now.getTime() || !session.url) {
    return {kind:"needs_attention" as const,sessionId:session.id};
  }
  const url=new URL(session.url);
  if(url.protocol!=="https:" || url.hostname!=="checkout.stripe.com" || url.username || url.password || url.port) {
    throw new Error("Unexpected Stripe Checkout URL.");
  }
  return {kind:"redirect" as const,sessionId:session.id,url:session.url};
}

/** Separate monthly-only server workflow, not a public route. No billing or default
 * card update. Never issue a fresh key after an uncertain creation. Stripe can prune
 * idempotency keys after 24h, so recovery stops after 20h for manual reconciliation.
 * All tests inject an isolated provider; production release remains blocked. */
export async function prepareMonthlyCheckoutOnce(input: Inputs) {
  // First confirm caller and capture the signed provider binding without effects.
  const binding=await input.store.withLockedRecord(input.agreementId,record=>{
    validateCaller(record,input);
    if(record.savedPaymentMethodId) throw new Error("Card already saved; use verified reconciliation.");
    return {record,result:{accountId:record.accountId,livemode:record.livemode,manual:record.snapshot.payment?.fixedInstallments?.version==="manual-monthly-card-save-v1"}};
  });
  const account=await input.stripe.accounts.retrieveCurrent();
  if(account.id!==binding.accountId) throw new Error("Wrong Stripe account.");
  const config=await input.stripe.paymentMethodConfigurations.retrieve(input.configurationId);
  // Provider configurations change independently of our agreement. Refuse unsafe
  // configuration even when the ID remains the same; no configuration writes.
  const available=Object.entries(config).filter(([,v])=>v && typeof v==="object" && "available" in v && v.available===true).map(([k])=>k);
  if(config.id!==input.configurationId || !config.active || config.livemode!==binding.livemode ||
      (!binding.manual && (available.length!==1 || available[0]!=="card")) ||
      (binding.manual && !available.includes("card"))) throw new Error("Monthly Checkout needs a verified card-only payment configuration.");

  const plan=await input.store.withLockedRecord<Plan>(input.agreementId,record=>{
    validateCaller(record,input);
    if(record.savedPaymentMethodId) throw new Error("Card already saved; reconcile.");
    const request=requestFor(record,input,config);
    const hash=digest(request);
    const existing=record.checkoutReservation;
    if(existing && (existing.requestSha256!==hash || existing.configurationId!==config.id)) {
      throw new Error("Setup request changed; reconcile the previous reservation.");
    }
    if(record.checkoutSessionId && !existing) throw new Error("Untracked session; reconcile before creating.");
    const reservation:Reservation=existing ?? {
      requestSha256:hash,configurationId:config.id,
      idempotencyKey:"homeatlas:monthly-setup:"+createHash("sha256").update(record.agreementId+":"+record.signedRevision).digest("hex"),
      reservedAt:input.now.toISOString(),
    };
    if(!record.checkoutSessionId && (!(Date.parse(reservation.reservedAt)<=input.now.getTime()) ||
        input.now.getTime()-Date.parse(reservation.reservedAt)>=20*60*60*1000)) {
      throw new Error("Old unresolved Checkout reservation; inspect Stripe before any retry.");
    }
    const updated={...record,checkoutReservation:reservation};
    return {record:updated,result:{record:updated,request,reservation}};
  });
  const session=plan.record.checkoutSessionId
    ? await input.stripe.checkout.sessions.retrieve(plan.record.checkoutSessionId)
    : await input.stripe.checkout.sessions.create(plan.request,{idempotencyKey:plan.reservation.idempotencyKey});
  verifySession(session,plan);
  if(plan.record.checkoutSessionId && session.id!==plan.record.checkoutSessionId) throw new Error("Session mismatch.");
  // Bind only a verified response to the exact durable reservation. The redirect
  // is unavailable until the CAS has committed; retries retrieve the same ID.
  await input.store.withLockedRecord(input.agreementId,record=>{
    validateCaller(record,input);
    if(record.checkoutReservation?.requestSha256!==plan.reservation.requestSha256 ||
        record.checkoutReservation?.idempotencyKey!==plan.reservation.idempotencyKey ||
        record.accountId!==plan.record.accountId ||
        (record.checkoutSessionId && record.checkoutSessionId!==session.id)) throw new Error("Checkout binding changed.");
    return {record:{...record,checkoutSessionId:session.id},result:null};
  });
  return resultFor(session,input);
}
