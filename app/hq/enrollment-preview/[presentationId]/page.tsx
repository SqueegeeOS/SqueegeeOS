import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import {
  ADMIN_SESSION_COOKIE_NAME,
  getAdminAccessMode,
  verifyAdminSessionToken,
} from "@/lib/admin/server-auth";
import { EnrollmentHandoffPage } from "@/components/enrollment/enrollment-handoff-page";
import { monthlyDraftBillingConsent, monthlyDraftBillingSummary, previewMonthlyInstallments } from "@/lib/enrollment/monthly-installments";
import { freezeFixedInstallments, readOwnerPreviewPlanPrice } from "@/lib/enrollment/fixed-installment-contract";
import { buildPublicEnrollmentAgreementSummary } from "@/lib/enrollment/public-agreement-summary";
import { loadOwnerRemotePreview } from "@/lib/enrollment/owner-remote-preview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Private Enrollment Preview | HomeAtlas HQ",
  robots: { index: false, follow: false, nocache: true },
};

export default async function OwnerEnrollmentPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ presentationId: string }>;
  searchParams: Promise<{ mode?: string; firstChargeDate?: string; planPriceCents?: string; renewal?: string }>;
}) {
  const [{ presentationId }, query] = await Promise.all([params, searchParams]);
  const monthly = query.mode === "monthly";
  const basePath = `/hq/enrollment-preview/${encodeURIComponent(presentationId)}`;
  const monthlyParams = new URLSearchParams({ mode: "monthly" });
  if (monthly && query.firstChargeDate) monthlyParams.set("firstChargeDate", query.firstChargeDate);
  if (monthly && query.firstChargeDate && query.planPriceCents) monthlyParams.set("planPriceCents", query.planPriceCents);
  if (monthly && query.firstChargeDate && query.renewal === "annual") monthlyParams.set("renewal", "annual");
  const previewPath = monthly ? `${basePath}?${monthlyParams}` : basePath;
  const jar = await cookies();
  if (getAdminAccessMode() !== "pin" || !verifyAdminSessionToken(jar.get(ADMIN_SESSION_COOKIE_NAME)?.value)) {
    redirect(`/hq?returnTo=${encodeURIComponent(previewPath)}`);
  }
  const preview = await loadOwnerRemotePreview(presentationId);
  if (!preview) notFound();
  const summary = preview.status.agreementSummary;
  const plan = preview.snapshot.plan;
  if (monthly && (!summary || plan.visits.reduce((n, visit) => n + visit.priceCents, 0) !== plan.annualizedValueCents)) notFound();
  let datedSnapshot;
  if (monthly && query.firstChargeDate) {
    if (!preview.customerEmailOnFile) notFound();
    try {
      datedSnapshot = freezeFixedInstallments(preview.snapshot, query.firstChargeDate, undefined, readOwnerPreviewPlanPrice(query.planPriceCents), query.renewal === "annual");
    } catch {
      notFound();
    }
  }
  const view = datedSnapshot
    ? { ...preview.status, agreementSummary: buildPublicEnrollmentAgreementSummary(datedSnapshot, "stripe_card") }
    : monthly && summary
    ? {
        ...preview.status,
        agreementSummary: {
          ...summary,
          paymentSummary: monthlyDraftBillingSummary,
          visits: summary.visits.map((visit, index) => ({ ...visit, notes: plan.visits[index]?.notes })),
        },
      }
    : preview.status;

  return (
    <>
      <p className="px-4 py-3 text-center text-xs">
        {monthly ? "Owner preview: proposed monthly plan. No automatic billing is set up." : "Owner preview: remote agreement with card added after signing."}{" "}
        {!preview.customerEmailOnFile ? "No customer email is on file. " : ""}
        No agreement has been sent from this preview.
      </p>
      <EnrollmentHandoffPage
        token="preview"
        initialStatus={view}
        previewMode
        previewAgreementHref={datedSnapshot ? `${basePath}/agreement?${monthlyParams}` : monthly ? undefined : `${basePath}/agreement`}
        monthlyReview={monthly && !datedSnapshot ? {
          payments: previewMonthlyInstallments(plan.annualizedValueCents, ""),
          billingConsent: monthlyDraftBillingConsent,
        } : undefined}
      />
    </>
  );
}
