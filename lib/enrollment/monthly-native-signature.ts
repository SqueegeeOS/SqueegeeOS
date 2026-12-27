import "server-only";
import { createHash,randomUUID } from "node:crypto";
import { generateSignedPDF } from "@/lib/agreement/generate-signed-pdf";
import { enrollmentAgreementPdfInput } from "./agreement-pdf-input";
import { monthlySnapshotRevision, monthlyCardSetupForSignedRecord, type MonthlyEnrollment } from "./monthly-enrollment-lifecycle";
import { enrollmentTokenMatches } from "./token";
import type { EnrollmentPacketRow } from "./types";
import type { MonthlySignedEvidence } from "./monthly-enrollment-durable-store";

const sha256=(data:Uint8Array)=>createHash("sha256").update(data).digest("hex");

/** Future monthly-only native signer. Caller reads the authoritative packet and
 * provider customer/account binding server-side. The public route stays disabled
 * until cancellation, billing and acknowledgment delivery are shipped and verified.
 * No legacy signed agreement, membership or Stripe operation is created here. */
export async function prepareMonthlyNativeSignature(input:{
  packet:EnrollmentPacketRow; token:string; presentedRevision:string;
  signatureDataUrl:string; acceptedAgreement:boolean; acceptedAnnualRenewal:boolean;
  customerId:string; accountId:string; livemode:boolean; now:Date;
}):Promise<{record: MonthlyEnrollment; evidence:MonthlySignedEvidence}> {
  const {packet,now}=input;
  const snapshot=packet.document_snapshot;
  const terms=snapshot.payment?.fixedInstallments;
  const revision=monthlySnapshotRevision(snapshot);
  if (!terms || packet.status!=="signature_sent" || packet.signature_provider!=="homeatlas_native" ||
      packet.sales_context!=="remote" || packet.payment_rail!=="stripe_card" ||
      packet.signed_at || packet.signed_agreement_id || packet.membership_id || packet.native_signature_started_at ||
      !Number.isFinite(Date.parse(packet.public_token_expires_at)) ||
      Date.parse(packet.public_token_expires_at)<=now.getTime() ||
      !enrollmentTokenMatches(input.token,packet.public_token_sha256) ||
      input.presentedRevision!==revision ||
      snapshot.disclosures.cancellationSummary.includes("Owner preview only") ||
      !input.acceptedAgreement ||
      input.acceptedAnnualRenewal!==(terms.autoRenew === true) ||
      !/^acct_[A-Za-z0-9]+$/.test(input.accountId) ||
      !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(input.signatureDataUrl) ||
      input.signatureDataUrl.length<100 || input.signatureDataUrl.length>1500000) {
    throw new Error("Monthly signing requires the current final private agreement and explicit consent.");
  }
  const signedAt=now.toISOString();
  const record:MonthlyEnrollment={
    packetId:packet.id,agreementId:randomUUID(),snapshot:structuredClone(snapshot),
    signedRevision:revision,signedAt,renewalConsentAt:input.acceptedAnnualRenewal?signedAt:null,
    customerId:input.customerId,accountId:input.accountId,livemode:input.livemode,
    receipt:null,checkoutSessionId:null,savedPaymentMethodId:null,renewalOffAt:null,
    renewalNotices:[],authorizedTermStarts:[],
  };
  // Validate the exact frozen schedule and future start without calling Stripe.
  monthlyCardSetupForSignedRecord(record,input.token,"https://www.squeegeeking.net",now);
  const bytes=await generateSignedPDF({...enrollmentAgreementPdfInput(record.snapshot),signedAt,signatureDataUrl:input.signatureDataUrl});
  return {record,evidence:{
    signatureSha256:sha256(Buffer.from(input.signatureDataUrl.split(",")[1]!,"base64")),
    pdfSha256:sha256(bytes),signedPdfBase64:Buffer.from(bytes).toString("base64"),
  }};
}
