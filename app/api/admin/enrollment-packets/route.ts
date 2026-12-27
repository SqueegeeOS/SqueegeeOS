import { NextResponse } from "next/server";
import { authorizeSalesPresentationRequest } from "@/lib/sales/sales-access";
import { getPresentation } from "@/lib/presentations/repository";
import {
  EnrollmentNotReadyError,
  sendEnrollmentPacket,
} from "@/lib/enrollment/send-packet";
import { loadEnrollmentPacketStatus } from "@/lib/enrollment/packet-status-server";
import { parseEnrollmentSubmission } from "@/lib/enrollment/submission";
import { repairRecordedNativeEnrollment } from "@/lib/enrollment/repair-recorded-native-enrollment";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export async function GET(request: Request) {
  const presentationId = new URL(request.url).searchParams
    .get("presentationId")
    ?.trim();
  const actor = presentationId
    ? await authorizeSalesPresentationRequest(request.headers, presentationId)
    : null;
  if (!presentationId || !actor) return unauthorized();

  try {
    const packet = await loadEnrollmentPacketStatus(presentationId, actor.kind === "admin");
    return NextResponse.json(
      { packet },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "The secure handoff status could not be loaded.";
    console.error("[enrollment-packets] status load failed", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (Object.hasOwn(body, "monthlyFirstChargeDate")) {
      return NextResponse.json({ error: "Monthly installments are preview-only. No packet was created." }, { status: 409 });
    }
    if (body.action === "repair_recorded_native_signature") {
      const presentationId = optionalText(body.presentationId);
      const actor = presentationId
        ? await authorizeSalesPresentationRequest(request.headers, presentationId)
        : null;
      if (!presentationId || !actor) return unauthorized();
      if (actor.kind !== "admin") {
        return NextResponse.json(
          { error: "Only HomeAtlas HQ can repair a recorded signature." },
          { status: 403 },
        );
      }
      const result = await repairRecordedNativeEnrollment(presentationId);
      return NextResponse.json(result);
    }
    const parsed = parseEnrollmentSubmission(body);
    const presentationId = parsed.ok
      ? parsed.value.presentationId
      : parsed.presentationId;
    const actor = presentationId
      ? await authorizeSalesPresentationRequest(request.headers, presentationId)
      : null;
    if (!presentationId || !actor) {
      return unauthorized();
    }
    if (!parsed.ok) {
      return NextResponse.json(
        { error: "Complete the customer, plan, rates, and sales context first." },
        { status: 400 },
      );
    }
    if(Object.hasOwn(body,"manualMonthlyAllInCents") && (actor.kind!=="admin" || typeof body.manualMonthlyAllInCents!=="number" ||
      !Number.isSafeInteger(body.manualMonthlyAllInCents) || body.manualMonthlyAllInCents<600 || body.manualMonthlyPriceApproved!==true)) {
      return NextResponse.json({error:"Owner-approved all-in monthly price is required."},{status:400});
    }
    const revising = body.action === "revise_unsigned_native";
    if (revising && actor.kind !== "admin") {
      return NextResponse.json({ error: "Only HomeAtlas HQ can revise an unsigned packet." }, { status: 403 });
    }
    const revisionId = optionalText(body.revisionId);
    const expectedTokenSha256 = optionalText(body.expectedTokenSha256);
    const revisionReason = optionalText(body.revisionReason);
    if (revising && (
      !revisionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(revisionId) ||
      !expectedTokenSha256 || !/^[0-9a-f]{64}$/.test(expectedTokenSha256) ||
      !revisionReason || revisionReason.length > 1000 ||
      parsed.value.signatureProvider !== "homeatlas_native"
    )) {
      return NextResponse.json({ error: "Revision requires a unique revision ID, the current token digest, and a reason." }, { status: 400 });
    }
    const signerName = optionalText(body.signerName);
    const signerEmail = optionalText(body.signerEmail);
    const signerPhone = optionalText(body.signerPhone);
    if (Boolean(signerName) !== Boolean(signerEmail)) {
      return NextResponse.json(
        { error: "A separate signer requires both a name and email." },
        { status: 400 },
      );
    }

    if (
      parsed.value.paymentRail === "manual_cash_check" &&
      actor.kind !== "admin"
    ) {
      return NextResponse.json(
        {
          error:
            "Cash/check accounts require HomeAtlas owner approval. Save the presentation and ask HQ to send this packet.",
        },
        { status: 403 },
      );
    }

    const presentation = await getPresentation(presentationId);
    if (!presentation) {
      return NextResponse.json({ error: "Presentation not found." }, { status: 404 });
    }
    if (revising && body.expectedPresentationUpdatedAt !== undefined &&
      body.expectedPresentationUpdatedAt !== presentation.updatedAt) {
      return NextResponse.json({ error: "The saved plan changed. Reload and review before revising." }, { status: 409 });
    }
    if (presentation.status === "signed" || presentation.agreementId) {
      return NextResponse.json(
        { error: "This presentation already has a signed agreement." },
        { status: 409 },
      );
    }

    const result = await sendEnrollmentPacket({
      manualMonthlyAllInCents: typeof body.manualMonthlyAllInCents==="number" ? body.manualMonthlyAllInCents : undefined,
      revision: revising ? { id: revisionId!, expectedTokenSha256: expectedTokenSha256!, reason: revisionReason! } : undefined,
      presentation,
      signer:
        signerName && signerEmail
          ? { name: signerName, email: signerEmail, phone: signerPhone }
          : undefined,
      tier: parsed.value.tier,
      firstVisitPrice: parsed.value.firstVisitPrice,
      recurringVisitPrice: parsed.value.recurringVisitPrice,
      annualizedValue: parsed.value.annualizedValue,
      salesContext: parsed.value.salesContext,
      homeSolicitationNoticeDays:
        parsed.value.homeSolicitationNoticeDays,
      paymentRail: parsed.value.paymentRail,
      signatureProvider: parsed.value.signatureProvider,
      actor:
        actor.kind === "admin"
          ? "homeatlas_hq"
          : `sales_rep:${actor.repSlug}`,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof EnrollmentNotReadyError) {
      return NextResponse.json(
        { error: error.message, readiness: error.readiness },
        { status: 409 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Enrollment handoff failed.";
    console.error("[enrollment-packets] send failed", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
