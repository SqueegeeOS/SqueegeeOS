import "server-only";
import type Stripe from "stripe";
import type {EnrollmentPacketRow} from "./types";
import type {MonthlyEnrollment,MonthlyRenewalStore} from "./monthly-enrollment-lifecycle";
import {monthlySnapshotRevision} from "./monthly-enrollment-lifecycle";
import type {MonthlySignedEvidence} from "./monthly-enrollment-durable-store";
import {enrollmentTokenMatches} from "./token";
import {prepareMonthlyNativeSignature} from "./monthly-native-signature";
import {prepareMonthlyCheckoutOnce} from "./monthly-checkout-once";
import {readVerifiedMonthlySetupEvidence} from "./monthly-setup-provider";
import {persistVerifiedMonthlySetup} from "./monthly-enrollment-verified-transitions";
import {getPrivateMonthlyReceipt,recordConfirmedMonthlyReceipt,type RetainedMonthlyDocumentRepository} from "./monthly-retained-document";

type SetupStripe=Pick<Stripe,"accounts"|"checkout"|"paymentMethodConfigurations"|"setupIntents"|"paymentMethods"|"events">;
type Dependencies={
  mode:"isolated_test";
  /** Server-side only; all data sources and provider account must be isolated. */
  testAccountId:string; configurationId:string; now:()=>Date; store:MonthlyRenewalStore; stripe:SetupStripe;
  findPacket:(token:string)=>Promise<EnrollmentPacketRow|null>;
  findAgreementId:(packetId:string)=>Promise<string|null>;
  resolveTestCustomer:(packet:EnrollmentPacketRow)=>Promise<{id:string;accountId:string;livemode:boolean}>;
  persistSignature:(input:{record:MonthlyEnrollment;evidence:MonthlySignedEvidence;expectedPacketTokenSha256:string;presentedToken:string})=>Promise<string>;
  documents:RetainedMonthlyDocumentRepository;
  verifyTestReceiptDelivery:(deliveryId:string)=>Promise<{agreementId:string;packetId:string;revision:string;documentSha256:string;deliveredAt:string}|null>;
};
type PrivateAccess={token:string;revision:string};

/** Deliberately not mounted in production. Integrates the exact service boundaries in
 * isolated tests while preventing a live Stripe session from entering this lane.
 * The release gate in the native enrollment/customer routes stays closed. */
export function createMonthlyEnrollmentStagingController(deps:Dependencies) {
  if(deps.mode!=="isolated_test" || !/^acct_[A-Za-z0-9]+$/.test(deps.testAccountId))throw new Error("Monthly staging requires an isolated test account.");
  async function packet(input:PrivateAccess) {
    const current=await deps.findPacket(input.token);
    if(!current || !enrollmentTokenMatches(input.token,current.public_token_sha256) ||
        !(Date.parse(current.public_token_expires_at)>deps.now().getTime()) ||
        !current.document_snapshot.payment?.fixedInstallments ||
        current.document_snapshot.disclosures.cancellationSummary.includes("Owner preview only") ||
        monthlySnapshotRevision(current.document_snapshot)!==input.revision)throw new Error("Current private signed monthly terms required.");
    return current;
  }
  function checkRecord(record:MonthlyEnrollment,agreementId:string) {
    if(record.agreementId!==agreementId || record.livemode || record.accountId!==deps.testAccountId ||
        record.signedRevision!==monthlySnapshotRevision(record.snapshot))throw new Error("Unexpected monthly staging binding.");
  }
  async function load(agreementId:string) {
    return deps.store.withLockedRecord(agreementId,record=>{
      checkRecord(record,agreementId);return {record,result:record};
    });
  }
  async function resolve(input:PrivateAccess) {
    const current=await packet(input);
    const agreementId=await deps.findAgreementId(current.id);
    if(!agreementId)throw new Error("Sign your monthly agreement first.");
    const record=await load(agreementId);
    if(record.packetId!==current.id || record.signedRevision!==input.revision)throw new Error("Signed agreement mismatch.");
    return {current,record};
  }
  async function setup(input:PrivateAccess) {
    const {current,record}=await resolve(input);
    if(record.savedPaymentMethodId)return {kind:"card_saved" as const,agreementId:record.agreementId};
    // Monthly terms are never passed to the legacy enrollment or billing rail.
    const result=await prepareMonthlyCheckoutOnce({store:deps.store,stripe:deps.stripe,agreementId:record.agreementId,
      revision:record.signedRevision,packetId:current.id,token:input.token,tokenSha256:current.public_token_sha256,
      tokenExpiresAt:current.public_token_expires_at,origin:"https://www.squeegeeking.net",configurationId:deps.configurationId,now:deps.now()});
    return {...result,agreementId:record.agreementId};
  }
  return {
    setup,
    async sign(input:PrivateAccess & {signatureDataUrl:string;acceptedAgreement:boolean;acceptedAnnualRenewal:boolean}) {
      const current=await packet(input);
      const existing=await deps.findAgreementId(current.id);
      if(!existing){
        // Customer/account binding is server-side; never accepts a customer ID from browser.
        const customer=await deps.resolveTestCustomer(current);
        if(customer.livemode || customer.accountId!==deps.testAccountId)throw new Error("Live customer is not allowed in monthly staging.");
        const prepared=await prepareMonthlyNativeSignature({packet:current,token:input.token,presentedRevision:input.revision,
          signatureDataUrl:input.signatureDataUrl,acceptedAgreement:input.acceptedAgreement,acceptedAnnualRenewal:input.acceptedAnnualRenewal,
          customerId:customer.id,accountId:customer.accountId,livemode:false,now:deps.now()});
        try{
          await deps.persistSignature({...prepared,expectedPacketTokenSha256:current.public_token_sha256,presentedToken:input.token});
        }catch(error){
          // A concurrent sign or ambiguous commit must reconcile the existing record,
          // never create another customer document or skip the durable record.
          if(!await deps.findAgreementId(current.id))throw error;
        }
      }
      return setup(input);
    },
    async reconcileProviderEvent(eventId:string) {
      if(!/^evt_[A-Za-z0-9]+$/.test(eventId))throw new Error("Invalid provider event.");
      // Never trust the success URL or a caller-supplied event body. Re-fetch from
      // the configured provider. A production webhook must additionally authenticate the signature.
      const event=await deps.stripe.events.retrieve(eventId);
      if(event.id!==eventId || event.type!=="setup_intent.succeeded" || event.livemode)throw new Error("Not a verified test setup event.");
      const intent=event.data.object as Stripe.SetupIntent;
      const metadata=intent.metadata;
      if(metadata?.homeatlas_operation!=="fixed_installment_enrollment_setup" || !metadata.agreement_id)throw new Error("Not this monthly lane.");
      const record=await load(metadata.agreement_id);
      if(!record.checkoutSessionId || !record.checkoutReservation || metadata.packet_id!==record.packetId ||
          metadata.signed_revision!==record.signedRevision)throw new Error("No durable matching Checkout binding.");
      const evidence=await readVerifiedMonthlySetupEvidence({stripe:deps.stripe,event,expected:{
        account:record.accountId,livemode:record.livemode,packetId:record.packetId,agreementId:record.agreementId,
        signedRevision:record.signedRevision,signedAt:record.signedAt,sessionId:record.checkoutSessionId,customerId:record.customerId,
      }});
      return persistVerifiedMonthlySetup({store:deps.store,agreementId:record.agreementId,revision:record.signedRevision,evidence,now:deps.now()});
    },
    async downloadReceipt(input:PrivateAccess) {
      const {current,record}=await resolve(input);
      return getPrivateMonthlyReceipt({repository:deps.documents,agreementId:record.agreementId,packetId:current.id,revision:record.signedRevision,
        token:input.token,tokenSha256:current.public_token_sha256,tokenExpiresAt:current.public_token_expires_at,now:deps.now()});
    },
    async confirmReceiptDelivery(deliveryId:string) {
      const delivery=await deps.verifyTestReceiptDelivery(deliveryId);
      if(!delivery)throw new Error("No verified receipt delivery.");
      const record=await load(delivery.agreementId);
      if(delivery.packetId!==record.packetId || delivery.revision!==record.signedRevision)throw new Error("Receipt binding changed.");
      return recordConfirmedMonthlyReceipt({repository:deps.documents,store:deps.store,agreementId:record.agreementId,
        packetId:record.packetId,revision:record.signedRevision,deliveredDocumentSha256:delivery.documentSha256,
        deliveredAt:delivery.deliveredAt,now:deps.now()});
    },
  };
}
