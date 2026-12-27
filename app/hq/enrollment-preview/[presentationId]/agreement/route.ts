import { cookies } from "next/headers";
import {
  ADMIN_SESSION_COOKIE_NAME,
  getAdminAccessMode,
  verifyAdminSessionToken,
} from "@/lib/admin/server-auth";
import { generateEnrollmentAgreementPreviewPDF } from "@/lib/agreement/generate-signed-pdf";
import { enrollmentAgreementPdfInput } from "@/lib/enrollment/agreement-pdf-input";
import { freezeFixedInstallments, readOwnerPreviewPlanPrice } from "@/lib/enrollment/fixed-installment-contract";
import { loadOwnerRemotePreview } from "@/lib/enrollment/owner-remote-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ presentationId: string }> },
) {
  const jar = await cookies();
  if (getAdminAccessMode() !== "pin" || !verifyAdminSessionToken(jar.get(ADMIN_SESSION_COOKIE_NAME)?.value)) {
    return new Response(null, { status: 404, headers });
  }
  const { presentationId } = await params;
  const preview = await loadOwnerRemotePreview(presentationId);
  if (!preview) return new Response(null, { status: 404, headers });

  const query = new URL(request.url).searchParams;
  let snapshot = preview.snapshot;
  if (query.get("mode") === "monthly") {
    try {
      if (!preview.customerEmailOnFile) return new Response(null, { status: 400, headers });
      snapshot = freezeFixedInstallments(snapshot, query.get("firstChargeDate"), undefined, readOwnerPreviewPlanPrice(query.get("planPriceCents")), query.get("renewal") === "annual");
    } catch {
      return new Response(null, { status: 400, headers });
    }
  }
  const bytes = await generateEnrollmentAgreementPreviewPDF({
    ...enrollmentAgreementPdfInput(snapshot),
    signedAt: preview.snapshot.createdAt,
  });
  return new Response(Buffer.from(bytes), {
    headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="homeatlas-owner-agreement-preview.pdf"',
    },
  });
}
