import "server-only";
import type Stripe from "stripe";
import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { getStripe } from "@/lib/stripe/server";
import { buildSupabaseMonthlyStore, persistInitialMonthlySignature } from "./monthly-enrollment-durable-store";
import { monthlySnapshotRevision, type MonthlyEnrollment } from "./monthly-enrollment-lifecycle";
import { prepareMonthlyNativeSignature } from "./monthly-native-signature";
import { prepareMonthlyCheckoutOnce,manualCardOnlyExclusions } from "./monthly-checkout-once";
import { readVerifiedMonthlySetupEvidence } from "./monthly-setup-provider";
import { persistVerifiedMonthlySetup } from "./monthly-enrollment-verified-transitions";
import { enrollmentTokenMatches } from "./token";
import { sendResendEmail } from "@/lib/communications/providers/resend-email";
import type { EnrollmentPacketRow } from "./types";

export const isManualMonthlyCardSave=(packet:EnrollmentPacketRow)=>packet.document_snapshot.payment?.fixedInstallments?.version==="manual-monthly-card-save-v1";
const origin="https://www.squeegeeking.net";

export async function manualMonthlyProvider() {
  const stripe=getStripe();
  const account=await stripe.accounts.retrieveCurrent();
  const configs=await stripe.paymentMethodConfigurations.list({limit:100});
  if(configs.has_more)throw new Error("Stripe configuration list requires review.");
  const defaults=configs.data.filter(c=>c.is_default && !c.application && !c.parent && c.active && c.livemode);
  if(defaults.length!==1)throw new Error("A unique active live Stripe default configuration is required.");
  const configuration=defaults[0]!;
  manualCardOnlyExclusions(configuration);
  // Never change the merchant's configuration. The exact signed enrollment
  // requests per-session exclusions and verifies the hosted result.
  const database=await createServiceRoleSupabaseClient().from("monthly_enrollment_signed_records").select("agreement_id").limit(1);
  if(database.error)throw new Error("Manual monthly signature storage has not been deployed.");
  return {stripe,accountId:account.id,configurationId:configuration.id};
}
function eligible(packet:EnrollmentPacketRow,token:string,revision:string) {
  return isManualMonthlyCardSave(packet) && packet.status==="signature_sent" && !!packet.signature_sent_at &&
    !packet.membership_id && !packet.signed_agreement_id && enrollmentTokenMatches(token,packet.public_token_sha256) &&
    Date.parse(packet.public_token_expires_at)>Date.now() && revision===monthlySnapshotRevision(packet.document_snapshot);
}
export async function getManualMonthlyRecord(packet:EnrollmentPacketRow):Promise<MonthlyEnrollment|null> {
  if(!isManualMonthlyCardSave(packet)) return null;
  const supabase=createServiceRoleSupabaseClient();
  const result=await supabase.from("monthly_enrollment_signed_records").select("agreement_id,signed_revision,immutable_record,state").eq("packet_id",packet.id).maybeSingle();
  if(result.error) throw new Error("Could not verify monthly signature.");
  if(!result.data) return null;
  const record={...result.data.immutable_record,...result.data.state} as MonthlyEnrollment;
  if(record.agreementId!==result.data.agreement_id || record.packetId!==packet.id || !record.livemode ||
     record.signedRevision!==result.data.signed_revision || record.signedRevision!==monthlySnapshotRevision(packet.document_snapshot) ||
     record.signedRevision!==monthlySnapshotRevision(record.snapshot)) throw new Error("Monthly signature revision mismatch.");
  return record;
}
async function savedCustomer(stripe:Stripe,packet:EnrollmentPacketRow) {
  const email=packet.customer_email.trim();
  // No case-insensitive fuzzy customer association. Look up original and lower-case.
  const candidates=new Map<string,Stripe.Customer>();
  for(const choice of new Set([email,email.toLowerCase()])) {
    const list=await stripe.customers.list({email:choice,limit:100});
    if(list.has_more) throw new Error("Too many matching Stripe customers; owner review required.");
    for(const customer of list.data) candidates.set(customer.id,customer);
  }
  if(candidates.size>1) throw new Error("Multiple matching Stripe customers; owner review required.");
  const matched=Array.from(candidates.values())[0];
  if(matched) {
    if(!matched.livemode || matched.email?.toLowerCase()!==email.toLowerCase() ||
       matched.name?.trim().toLowerCase()!==packet.customer_name.trim().toLowerCase()) throw new Error("Existing Stripe customer identity needs review.");
    return matched;
  }
  return stripe.customers.create({name:packet.customer_name,email,
    metadata:{homeatlas_operation:"manual_monthly_card_save",packet_id:packet.id}},
    {idempotencyKey:`homeatlas:manual-monthly:${packet.id}:customer`});
}
export async function signAndPrepareManualMonthly(input:{packet:EnrollmentPacketRow;token:string;revision:string;signatureDataUrl:string;acceptedAnnualRenewal:boolean}) {
  const {packet,token,revision}=input;
  if(!eligible(packet,token,revision) || !input.acceptedAnnualRenewal ||
     !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(input.signatureDataUrl) ||
     input.signatureDataUrl.length<100 || input.signatureDataUrl.length>1500000) throw new Error("Open and sign the current private agreement.");
  const {stripe,accountId}=await manualMonthlyProvider();
  const supabase=createServiceRoleSupabaseClient();
  let record=await getManualMonthlyRecord(packet);
  if(!record) {
    const customer=await savedCustomer(stripe,packet);
    if(!customer.livemode) throw new Error("Unexpected Stripe customer.");
    const prepared=await prepareMonthlyNativeSignature({packet,token,presentedRevision:revision,
      signatureDataUrl:input.signatureDataUrl,acceptedAgreement:true,acceptedAnnualRenewal:true,
      customerId:customer.id,accountId,livemode:true,now:new Date()});
    try { await persistInitialMonthlySignature({supabase,...prepared,expectedPacketTokenSha256:packet.public_token_sha256,presentedToken:token}); }
    catch(error) { if(!await getManualMonthlyRecord(packet)) throw error; }
    record=await getManualMonthlyRecord(packet);
  }
  return continueManualMonthlySetup({packet,token,revision});
}
export async function continueManualMonthlySetup(input:{packet:EnrollmentPacketRow;token:string;revision:string}) {
  const {packet,token,revision}=input;
  if(!eligible(packet,token,revision)) throw new Error("Open your current private agreement.");
  const {stripe,accountId,configurationId}=await manualMonthlyProvider();
  const supabase=createServiceRoleSupabaseClient(),store=buildSupabaseMonthlyStore(supabase);
  const record=await getManualMonthlyRecord(packet);
  if(!record || record.accountId!==accountId) throw new Error("Signed agreement or Stripe account mismatch.");
  if(record.savedPaymentMethodId) return {status:"payment_complete" as const};
  const result=await prepareMonthlyCheckoutOnce({store,stripe,agreementId:record.agreementId,
    revision,packetId:packet.id,token,tokenSha256:packet.public_token_sha256,tokenExpiresAt:packet.public_token_expires_at,
    origin,configurationId,now:new Date()});
  if(result.kind==="redirect") {
    const row=await supabase.from("monthly_enrollment_signed_records").select("signed_pdf_base64").eq("agreement_id",record.agreementId).single();
    if(row.error || !row.data?.signed_pdf_base64) throw new Error("Retained signed agreement unavailable.");
    // The same signed PDF is also available on the private page. Idempotency keeps
    // retries from sending multiple receipt emails.
    const mail=await sendResendEmail({to:packet.customer_email,replyTo:"thesqueegeekingllc@gmail.com",
      subject:"Your signed SqueegeeKing agreement and secure card setup",
      text:`Your signed agreement is attached. Return to your private enrollment page: ${origin}/enroll/${encodeURIComponent(token)}. Save your card securely; no payment or subscription is created. We will confirm the first payment date separately.`,
      attachments:[{filename:"SqueegeeKing-signed-agreement.pdf",content:row.data.signed_pdf_base64}],
      idempotencyKey:`manual-monthly-signed-${record.agreementId}`});
    if(!mail.ok) throw new Error("Your signature is saved; signed-copy delivery needs retry.");
    return {status:"payment_sent" as const,paymentUrl:result.url};
  }
  return {status:"signature_complete" as const};
}
export async function reconcileManualMonthlySetup(event:Stripe.Event) {
  if(event.type!=="setup_intent.succeeded") return "ignored";
  const intent=event.data.object as Stripe.SetupIntent;
  if(intent.metadata?.homeatlas_operation!=="fixed_installment_enrollment_setup") return "ignored";
  const {stripe,accountId}=await manualMonthlyProvider();
  const supabase=createServiceRoleSupabaseClient();
  const packetResult=await supabase.from("enrollment_packets").select("*").eq("id",intent.metadata.packet_id).maybeSingle();
  if(packetResult.error || !packetResult.data) throw new Error("Monthly SetupIntent has no packet.");
  const packet=packetResult.data as EnrollmentPacketRow;
  if(!isManualMonthlyCardSave(packet)) return "ignored";
  const record=await getManualMonthlyRecord(packet);
  if(!record || !record.checkoutSessionId || record.accountId!==accountId ||
      record.agreementId!==intent.metadata.agreement_id || record.signedRevision!==intent.metadata.signed_revision) throw new Error("Monthly setup binding not ready; retry.");
  const evidence=await readVerifiedMonthlySetupEvidence({stripe,event,expected:{account:accountId,livemode:true,
    packetId:packet.id,agreementId:record.agreementId,signedRevision:record.signedRevision,
    signedAt:record.signedAt,sessionId:record.checkoutSessionId,customerId:record.customerId}});
  await persistVerifiedMonthlySetup({store:buildSupabaseMonthlyStore(supabase),agreementId:record.agreementId,revision:record.signedRevision,evidence,now:new Date()});
  // Intentionally DO NOT update membership, ARR, invoice default, or subscription.
  return "processed";
}
