import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { buildPortalAccessUrl } from "@/lib/membership/portal-access";
import {getManualMonthlyRecord,isManualMonthlyCardSave,manualMonthlyProvider} from "./manual-monthly-card-save";
import {monthlySnapshotRevision} from "./monthly-enrollment-lifecycle";
import {enrollmentTokenMatches} from "./token";
import { findEnrollmentPacketByToken } from "./packet-token-repository";
import type {
  EnrollmentDocumentSnapshot,
  EnrollmentPacketStatus,
  EnrollmentSignatureProvider,
} from "./types";
import {
  normalizePaymentRail,
  type PaymentRail,
} from "@/lib/billing/payment-rail";
import {
  buildPublicEnrollmentAgreementSummary,
  type PublicEnrollmentAgreementSummary,
} from "./public-agreement-summary";

export interface PublicEnrollmentStatus {
  manualMonthlyRevision?: string;
  customerFirstName: string;
  maskedEmail: string;
  reminderPhoneLast4: string | null;
  propertyAddress: string;
  planName: string;
  cadence: string;
  firstVisitPriceCents: number;
  recurringVisitPriceCents: number;
  agreementSummary: PublicEnrollmentAgreementSummary | null;
  paymentRail: PaymentRail;
  signatureProvider: EnrollmentSignatureProvider;
  status: EnrollmentPacketStatus;
  agreementComplete: boolean;
  signingAvailable: boolean;
  paymentComplete: boolean;
  paymentUrl: string | null;
  paymentUrlExpiresAt: string | null;
  portalUrl: string | null;
  needsHelp: boolean;
  updatedAt: string;
}
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "your email";
  return `${local.slice(0, 1)}${"•".repeat(Math.min(5, Math.max(2, local.length - 1)))}@${domain}`;
}

export async function loadPublicEnrollmentStatus(
  token: string,
): Promise<PublicEnrollmentStatus | null> {
  const packet = await findEnrollmentPacketByToken(token);
  if (!packet) return null;

  const supabase = createServiceRoleSupabaseClient();
  const signatureProvider: EnrollmentSignatureProvider =
    packet.signature_provider === "homeatlas_native"
      ? "homeatlas_native"
      : "docusign";
  const paymentRail = normalizePaymentRail(packet.payment_rail);
  if (new Date(packet.public_token_expires_at).getTime() <= Date.now()) return null;
  const snapshot = packet.document_snapshot as EnrollmentDocumentSnapshot;
  if(isManualMonthlyCardSave(packet)) {
    if(packet.status!=="signature_sent" || !enrollmentTokenMatches(token,packet.public_token_sha256)) return null;
    const record=await getManualMonthlyRecord(packet);
    let paymentUrl:string|null=null, paymentUrlExpiresAt:string|null=null;
    if(record?.checkoutSessionId && !record.savedPaymentMethodId) {
      try {
        const {stripe,accountId}=await manualMonthlyProvider();
        const sess=await stripe.checkout.sessions.retrieve(record.checkoutSessionId);
        if(accountId===record.accountId && sess.mode==="setup" && sess.livemode &&
           sess.metadata?.agreement_id===record.agreementId && sess.metadata?.signed_revision===record.signedRevision &&
           sess.status==="open" && sess.expires_at*1000>Date.now() && sess.url && new URL(sess.url).origin==="https://checkout.stripe.com") {
          paymentUrl=sess.url;paymentUrlExpiresAt=new Date(sess.expires_at*1000).toISOString();
        }
      }catch { /* A signed agreement is still available if Stripe is temporarily unavailable. */ }
    }
    return {customerFirstName:firstName(packet.customer_name),maskedEmail:maskEmail(packet.customer_email),reminderPhoneLast4:null,
      propertyAddress:snapshot.property.fullAddress,planName:snapshot.plan.tierLabel,cadence:snapshot.plan.cadence,
      firstVisitPriceCents:packet.first_visit_price_cents,recurringVisitPriceCents:packet.recurring_visit_price_cents,
      agreementSummary:buildPublicEnrollmentAgreementSummary(snapshot,paymentRail),paymentRail,signatureProvider,
      manualMonthlyRevision:monthlySnapshotRevision(snapshot),
      status:record?.savedPaymentMethodId?"payment_complete":record?(paymentUrl?"payment_sent":"signature_complete"):"signature_sent",
      agreementComplete:!!record,signingAvailable:!record,paymentComplete:!!record?.savedPaymentMethodId,
      paymentUrl,paymentUrlExpiresAt,portalUrl:null,needsHelp:false,updatedAt:packet.updated_at};
  }
  let portalUrl: string | null = null;
  if (packet.status === "portal_ready" && packet.membership_id) {
    const membership = await supabase
      .from("memberships")
      .select("portal_access_token")
      .eq("id", packet.membership_id)
      .maybeSingle();
    if (membership.data?.portal_access_token) {
      portalUrl = buildPortalAccessUrl(
        membership.data.portal_access_token as string,
      );
    }
  }
  const paymentUrlOpen = Boolean(
    packet.stripe_payment_url &&
      packet.stripe_payment_url_expires_at &&
      new Date(packet.stripe_payment_url_expires_at).getTime() > Date.now() &&
      !packet.payment_completed_at,
  );
  const agreementComplete = Boolean(
    packet.signed_at ||
      [
        "signature_complete",
        "payment_ready",
        "payment_sent",
        "payment_complete",
        "portal_ready",
      ].includes(packet.status),
  );
  const paymentComplete = Boolean(
    packet.payment_completed_at ||
      packet.status === "payment_complete" ||
      packet.status === "portal_ready",
  );
  return {
    customerFirstName: firstName(packet.customer_name),
    maskedEmail: maskEmail(packet.customer_email),
    reminderPhoneLast4: snapshot.customer.phone?.replace(/\D/g, "").slice(-4) || null,
    propertyAddress: snapshot.property.fullAddress,
    planName: snapshot.plan.tierLabel,
    cadence: snapshot.plan.cadence,
    firstVisitPriceCents: packet.first_visit_price_cents,
    recurringVisitPriceCents: packet.recurring_visit_price_cents,
    agreementSummary: buildPublicEnrollmentAgreementSummary(
      snapshot,
      paymentRail,
    ),
    paymentRail,
    signatureProvider,
    status: packet.status,
    agreementComplete,
    signingAvailable:
      packet.status === "signature_sent" &&
      (signatureProvider === "homeatlas_native" ||
        Boolean(packet.docusign_envelope_id)) &&
      !agreementComplete,
    paymentComplete,
    paymentUrl: paymentUrlOpen ? packet.stripe_payment_url : null,
    paymentUrlExpiresAt: paymentUrlOpen
      ? packet.stripe_payment_url_expires_at
      : null,
    portalUrl,
    needsHelp:
      packet.status === "needs_attention" || Boolean(packet.last_error_code),
    updatedAt: packet.updated_at,
  };
}
