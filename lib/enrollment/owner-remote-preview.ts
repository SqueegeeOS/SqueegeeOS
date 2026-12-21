import "server-only";

import { getPresentation } from "@/lib/presentations/repository";
import { computePresentationRates } from "@/lib/presentations/calculations";
import type { PresentationData } from "@/lib/presentations/types";
import {
  buildEnrollmentDocumentSnapshot,
  normalizeEnrollmentEmail,
} from "./document-snapshot";
import { buildPublicEnrollmentAgreementSummary } from "./public-agreement-summary";
import type { PublicEnrollmentStatus } from "./public-status";

export function buildOwnerRemotePreview(presentation: PresentationData) {
  if (presentation.status === "signed" || presentation.agreementId) return null;

  const rates = computePresentationRates(presentation);
  const customerEmail = normalizeEnrollmentEmail(presentation.clientEmail);
  const paymentRail = "stripe_card";
  const snapshot = buildEnrollmentDocumentSnapshot({
    presentation: {
      ...presentation,
      // A missing recipient must not block viewing a draft, or ever become a send destination.
      clientEmail: customerEmail ?? "review-only@example.invalid",
    },
    tier: presentation.tier,
    firstVisitPrice: rates.carePlanPricing?.visits[0]?.total ?? rates.visitRate,
    recurringVisitPrice: rates.visitRate,
    annualizedValue: rates.annualRate,
    salesContext: "remote",
    homeSolicitationNoticeDays: null,
    paymentRail,
    createdAt: presentation.updatedAt,
  });
  const status: PublicEnrollmentStatus = {
    customerFirstName: snapshot.customer.name.split(/\s+/)[0] || "there",
    maskedEmail: customerEmail ? "your email" : "email not on file",
    reminderPhoneLast4: snapshot.customer.phone?.replace(/\D/g, "").slice(-4) || null,
    propertyAddress: snapshot.property.fullAddress,
    planName: snapshot.plan.tierLabel,
    cadence: snapshot.plan.cadence,
    firstVisitPriceCents: snapshot.plan.firstVisitPriceCents,
    recurringVisitPriceCents: snapshot.plan.recurringVisitPriceCents,
    agreementSummary: buildPublicEnrollmentAgreementSummary(snapshot, paymentRail),
    paymentRail,
    signatureProvider: "homeatlas_native",
    status: "signature_sent",
    agreementComplete: false,
    signingAvailable: true,
    paymentComplete: false,
    paymentUrl: null,
    paymentUrlExpiresAt: null,
    portalUrl: null,
    needsHelp: false,
    updatedAt: snapshot.createdAt,
  };
  return { snapshot, status, customerEmailOnFile: Boolean(customerEmail) };
}

export async function loadOwnerRemotePreview(presentationId: string) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(presentationId)) return null;
  const presentation = await getPresentation(presentationId);
  if (!presentation || !presentation.clientName.trim() || !presentation.clientAddress.trim()) {
    return null;
  }
  return buildOwnerRemotePreview(presentation);
}
