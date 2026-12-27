import { NextResponse } from "next/server";
import { authorizeSalesPresentationRequest } from "@/lib/sales/sales-access";
import { getPresentation } from "@/lib/presentations/repository";
import { buildEnrollmentDocumentSnapshot } from "@/lib/enrollment/document-snapshot";
import { loadEnrollmentPacketStatus } from "@/lib/enrollment/packet-status-server";
import { buildEnrollmentPreflightReport } from "@/lib/enrollment/preflight";
import { getEnrollmentReadiness } from "@/lib/enrollment/readiness";
import { parseEnrollmentSubmission } from "@/lib/enrollment/submission";
import { getEnrollmentRecipientGate } from "@/lib/enrollment/release-control";

import {
  previewMonthlyInstallments, monthlyDraftBillingSummary, monthlyDraftBillingConsent,
} from "@/lib/enrollment/monthly-installments";

import {freezeManualMonthlyCardSave} from "@/lib/enrollment/fixed-installment-contract";
import {manualMonthlyProvider} from "@/lib/enrollment/manual-monthly-card-save";
import { buildPublicEnrollmentAgreementSummary } from "@/lib/enrollment/public-agreement-summary";
import type { PublicEnrollmentStatus } from "@/lib/enrollment/public-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const parsed = parseEnrollmentSubmission(body);
    const presentationId = parsed.ok
      ? parsed.value.presentationId
      : parsed.presentationId;
    const actor = presentationId
      ? await authorizeSalesPresentationRequest(request.headers, presentationId)
      : null;
    if (!presentationId || !actor) return unauthorized();
    if (!parsed.ok) {
      return NextResponse.json(
        { error: "Complete the customer, plan, rates, and sales context first." },
        { status: 400 },
      );
    }

    const presentation = await getPresentation(presentationId);
    if (!presentation) {
      return NextResponse.json(
        { error: "Presentation not found." },
        { status: 404 },
      );
    }

    let snapshot = buildEnrollmentDocumentSnapshot({
      presentation,
      tier: parsed.value.tier,
      firstVisitPrice: parsed.value.firstVisitPrice,
      recurringVisitPrice: parsed.value.recurringVisitPrice,
      annualizedValue: parsed.value.annualizedValue,
      salesContext: parsed.value.salesContext,
      homeSolicitationNoticeDays:
        parsed.value.homeSolicitationNoticeDays,
      paymentRail: parsed.value.paymentRail,
    });
    if(Object.hasOwn(body,"manualMonthlyAllInCents")) {
      if(actor.kind!=="admin" || typeof body.manualMonthlyAllInCents!=="number" || body.manualMonthlyPriceApproved!==true) return NextResponse.json({error:"Owner-approved all-in monthly price is required."},{status:403});
      await manualMonthlyProvider();
      snapshot=freezeManualMonthlyCardSave(snapshot,body.manualMonthlyAllInCents);
    }
    if (Object.hasOwn(body, "monthlyFirstChargeDate")) {
      if (actor.kind !== "admin") {
        return NextResponse.json({ error: "Monthly installment review is limited to HQ." }, { status: 403 });
      }
      if (parsed.value.paymentRail !== "stripe_card") {
        return NextResponse.json({ error: "Monthly card installments require the Stripe card option." }, { status: 400 });
      }
      const total = snapshot.plan.visits.reduce((sum, visit) => sum + visit.priceCents, 0);
      if (total !== snapshot.plan.annualizedValueCents) {
        return NextResponse.json({ error: "The service visit prices must add up to the annual plan total before preview." }, { status: 400 });
      }
      const payments = previewMonthlyInstallments(total, body.monthlyFirstChargeDate);
      const agreementSummary = buildPublicEnrollmentAgreementSummary(snapshot, "stripe_card");
      const customerView: PublicEnrollmentStatus = {
        customerFirstName: snapshot.customer.name.trim().split(/\s+/)[0] || "there",
        maskedEmail: "the email address on file",
        reminderPhoneLast4: snapshot.customer.phone?.replace(/\D/g, "").slice(-4) || null,
        propertyAddress: snapshot.property.fullAddress,
        planName: snapshot.plan.tierLabel,
        cadence: snapshot.plan.cadence,
        firstVisitPriceCents: snapshot.plan.firstVisitPriceCents,
        recurringVisitPriceCents: snapshot.plan.recurringVisitPriceCents,
        agreementSummary: {
          ...agreementSummary,
          paymentSummary: monthlyDraftBillingSummary,
          visits: agreementSummary.visits.map((visit, index) => ({
            ...visit,
            ...(snapshot.plan.visits[index]?.notes.trim()
              ? { notes: snapshot.plan.visits[index].notes }
              : {}),
          })),
        },
        paymentRail: "stripe_card",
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
      return NextResponse.json({
        monthlyDraft: {
          payments, customerView,
          billingConsent: monthlyDraftBillingConsent,
        },
      }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
    }
    const [readiness, existingPacket] = await Promise.all([
      getEnrollmentReadiness(),
      loadEnrollmentPacketStatus(presentationId),
    ]);
    const report = buildEnrollmentPreflightReport({
      snapshot,
      readiness,
      actorKind: actor.kind,
      presentationCanEnroll:
        presentation.status !== "signed" && !presentation.agreementId,
      existingPacketStatus: existingPacket?.status ?? null,
      recipientGate: getEnrollmentRecipientGate(snapshot.customer.email),
      signatureProvider: parsed.value.signatureProvider,
    });

    return NextResponse.json(
      { report, ...(snapshot.payment?.fixedInstallments?.version==="manual-monthly-card-save-v1" ? {manualMonthlySummary:buildPublicEnrollmentAgreementSummary(snapshot,"stripe_card")} : {}) },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "The no-send enrollment rehearsal failed.";
    console.error("[enrollment-preflight] check failed", { message });
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
