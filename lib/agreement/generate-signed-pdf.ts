import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import fs from "fs";
import { resolveEnrollmentSavings } from "@/lib/membership/enrollment-savings";
import path from "path";
import {
  ADDON_DISCOUNT_FINE_PRINT,
  agreementTemplateFilename,
  normalizeToSqueegeeKingTier,
  planNameForAgreement,
  SQUEEGEEKING_TIERS,
  type SqueegeeKingTierId,
  type SqueegeeKingTierDefinition,
} from "@/lib/membership/tier-config";
import {
  buildAgreementPricingSnapshot,
  formatAgreementDollars,
  type AgreementPricingSnapshot,
} from "@/lib/agreement/agreement-pricing";
import {
  MEMBERSHIP_BILLING_FINE_PRINT_BODY,
  membershipCancellationReimbursementClause,
} from "@/lib/agreement/agreement-content";
import {
  AgreementPdfLayout,
  type SignaturePlacement,
} from "@/lib/agreement/pdf-layout";
import type { AgreementKind } from "@/lib/agreement/one-time-agreement";
import type { PresentationQuoteSnapshot } from "@/lib/presentations/quote-snapshot";
import type {
  CarePlanPricing,
  PresentationCarePlan,
} from "@/lib/presentations/care-plan";
import {
  serviceStateLabel,
  summarizeCarePlan,
} from "@/lib/presentations/care-plan";
import {
  ONE_TIME_AGREEMENT_TITLE,
  ONE_TIME_AGREEMENT_TEMPLATE,
  ONE_TIME_SERVICE_SCOPE,
} from "@/lib/agreement/one-time-agreement";

export interface GenerateSignedPDFInput {
  memberName: string;
  signedAt: string;
  signatureDataUrl: string;
  tier: string;
  agreementTier?: SqueegeeKingTierId;
  agreementKind?: AgreementKind;
  propertyName: string;
  monthlyPrice?: number;
  homeSqft?: number;
  twoStory?: boolean;
  includeScreens?: boolean;
  includeInterior?: boolean;
  quoteSnapshot?: PresentationQuoteSnapshot | null;
  carePlan?: PresentationCarePlan | null;
  carePlanPricing?: CarePlanPricing | null;
  annualPrice?: number;
  pricingSnapshot?: AgreementPricingSnapshot;
  enrollmentSavings?: number;
  /** Frozen enrollment disclosures; existing direct-sign callers may omit them. */
  enrollmentDisclosures?: {
    billingSummary: string;
    manualMonthlyCardSave?: boolean;
    installmentSchedule?: ReadonlyArray<{ date: string; amountCents: number }>;
    billingConsent: string;
    cancellationSummary: string;
    renewalSummary: string;
    rateChangeSummary: string;
  };
}

/** Overlay coordinates for designer PDF templates (origin bottom-left). */
const TEMPLATE_SIGNATURE_PLACEMENT: Record<
  SqueegeeKingTierId,
  SignaturePlacement
> = {
  biannual: {
    pageIndex: -1,
    nameX: 72,
    nameY: 118,
    dateX: 360,
    dateY: 118,
    sigX: 72,
    sigY: 128,
    sigW: 220,
    sigH: 52,
  },
  quarterly: {
    pageIndex: -1,
    nameX: 72,
    nameY: 118,
    dateX: 360,
    dateY: 118,
    sigX: 72,
    sigY: 128,
    sigW: 220,
    sigH: 52,
  },
  triannual: {
    pageIndex: -1,
    nameX: 72,
    nameY: 118,
    dateX: 360,
    dateY: 118,
    sigX: 72,
    sigY: 128,
    sigW: 220,
    sigH: 52,
  },
};

function formatSignedDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  });
}

function decodeSignatureDataUrl(
  dataUrl: string,
): { bytes: Uint8Array; mime: "png" | "jpeg" } | null {
  const match = dataUrl.match(/^data:image\/(png|jpeg);base64,(.+)$/i);
  if (!match?.[1] || !match[2]) return null;
  const mime = match[1].toLowerCase() === "jpeg" ? "jpeg" : "png";
  return {
    mime,
    bytes: Uint8Array.from(Buffer.from(match[2], "base64")),
  };
}

async function loadTemplateBytes(
  kind: AgreementKind,
  tier: SqueegeeKingTierId,
): Promise<Uint8Array | null> {
  if (kind === "membership" && tier === "triannual") {
    return null;
  }
  const filename =
    kind === "one_time"
      ? ONE_TIME_AGREEMENT_TEMPLATE
      : agreementTemplateFilename(tier);
  const templatePath = path.join(process.cwd(), "public/documents", filename);
  try {
    await fs.promises.access(templatePath);
    return fs.readFileSync(templatePath);
  } catch {
    if (kind === "one_time") {
      return null;
    }
    const legacyPath = path.join(
      process.cwd(),
      "public/documents/homeatlas-agreement.pdf",
    );
    try {
      await fs.promises.access(legacyPath);
      return fs.readFileSync(legacyPath);
    } catch {
      return null;
    }
  }
}

export function agreementBenefitsForPdf(
  tier: SqueegeeKingTierDefinition,
  hasPersonalizedScope: boolean,
): string[] {
  if (!hasPersonalizedScope) return tier.benefits;
  // Cadence alone does not promise a particular service or treatment.
  return tier.benefits.filter(
    (benefit) =>
      !/exterior window cleaning|rainblock|hard water stain removal/i.test(
        benefit,
      ),
  );
}

async function buildProgrammaticAgreement(
  input: GenerateSignedPDFInput,
  skTier: SqueegeeKingTierId,
  preview = false,
): Promise<{ pdfDoc: PDFDocument; signaturePlacement: SignaturePlacement }> {
  const def = SQUEEGEEKING_TIERS[skTier];
  const pricing =
    input.pricingSnapshot ??
    buildAgreementPricingSnapshot({
      tier: skTier,
      visitPrice: input.monthlyPrice,
      quoteSnapshot: input.quoteSnapshot,
      homeSqft: input.homeSqft,
      twoStory: input.twoStory,
      includeScreens: input.includeScreens,
      includeInterior: input.includeInterior,
    });

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const layout = new AgreementPdfLayout(pdfDoc, font, fontBold);

  layout.drawParagraph(
    (input.carePlan
      ? "HOME CARE PLAN AGREEMENT"
      : planNameForAgreement(skTier)
    ).toUpperCase(),
    { size: 14, bold: true },
  );
  layout.gap(6);
  layout.drawParagraph(`Member: ${input.memberName}`);
  layout.drawParagraph(`Property: ${input.propertyName}`);
  layout.drawParagraph(
    `${preview ? "Prepared" : "Signed"}: ${formatSignedDateTime(input.signedAt)}`,
  );

  layout.drawHeading(input.carePlan ? "Membership Features" : "Membership Benefits");
  for (const benefit of agreementBenefitsForPdf(def, Boolean(input.carePlan))) {
    layout.drawBullet(benefit);
  }

  if (!input.carePlan && def.exclusions.length > 0) {
    layout.drawHeading("Upgrade to Quarterly for");
    for (const item of def.exclusions) {
      layout.drawParagraph(`  —  ${item}`, { size: 9 });
    }
  }

  layout.drawHeading(`${def.label} Membership`);
  layout.drawParagraph(
    input.enrollmentDisclosures?.manualMonthlyCardSave ? `${pricing.visitsPerYear} planned service visits per year · paid monthly, not per visit` : `${formatAgreementDollars(pricing.membershipPerVisit)}${
      input.carePlan ? " average" : ""
    } per visit · ${pricing.visitsPerYear} visits per year`,
  );
  layout.drawParagraph(
    `Member discount on add-ons: ${def.addonDiscount}% off (while payments active)`,
  );
  layout.drawParagraph(
    `Annual membership: ${input.enrollmentDisclosures?.manualMonthlyCardSave || input.enrollmentDisclosures?.installmentSchedule
      ? new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(input.annualPrice ?? pricing.membershipAnnual)
      : formatAgreementDollars(input.annualPrice ?? pricing.membershipAnnual)}`,
    { bold: true },
  );

  if (input.carePlan?.tier === skTier) {
    layout.drawHeading("Your Service Rhythm");
    layout.drawParagraph(input.carePlan.summary || summarizeCarePlan(input.carePlan), {
      size: 9,
      lineHeight: 12,
    });
    for (const [index, visit] of input.carePlan.visits.entries()) {
      const scheduledPrice = input.carePlanPricing?.visits[index]?.total;
      const scope = [
        `Exterior windows: ${serviceStateLabel(visit.exteriorWindows).toLowerCase()}`,
        `Interior windows: ${serviceStateLabel(visit.interiorWindows).toLowerCase()}`,
        `Screens: ${serviceStateLabel(visit.screens).toLowerCase()}`,
        `Cobweb removal: ${serviceStateLabel(visit.cobwebRemoval).toLowerCase()}`,
        `Solar panels: ${serviceStateLabel(visit.solarPanels).toLowerCase()}`,
        `Pressure washing: ${serviceStateLabel(visit.pressureWashing).toLowerCase()}`,
        ...(visit.gutterCleaning && visit.gutterCleaning !== "not_included"
          ? [`Gutter cleaning: ${serviceStateLabel(visit.gutterCleaning).toLowerCase()}`]
          : []),
      ].join("; ");
      layout.drawParagraph(
        `${index + 1}. ${visit.label} (${visit.timing})${
          typeof scheduledPrice === "number"
            ? ` - ${formatAgreementDollars(scheduledPrice)}`
            : ""
        } - ${scope}${
          visit.notes ? `; ${visit.notes}` : ""
        }`,
        { size: 8, lineHeight: 11 },
      );
    }
    if (input.carePlan.customerChoiceNote) {
      layout.drawParagraph(input.carePlan.customerChoiceNote, {
        size: 8,
        lineHeight: 11,
      });
    }
  }

  // Generic tier savings are based on window-cleaning retail rates and do
  // not describe a personalized solar or mixed-service plan.
  if (!input.carePlan) {
    if (pricing.kind === "included") {
      layout.drawQuarterlyIncludedHighlight(pricing);
    } else {
      layout.drawBiannualSavingsHighlight(pricing);
    }
  }

  layout.drawHeading("Terms — Billing & Payment");
  layout.drawParagraph(
    input.enrollmentDisclosures?.billingSummary ?? MEMBERSHIP_BILLING_FINE_PRINT_BODY,
    { size: 8, lineHeight: 12 },
  );
  for (const [index, payment] of (input.enrollmentDisclosures?.installmentSchedule ?? []).entries()) {
    layout.drawParagraph(`Installment ${index + 1} — ${payment.date} (Pacific): $${(payment.amountCents / 100).toFixed(2)}`, { size: 8, lineHeight: 12 });
  }
  if (input.enrollmentDisclosures?.billingConsent) {
    layout.drawParagraph(input.enrollmentDisclosures.billingConsent, {
      size: 8,
      lineHeight: 12,
    });
  }

  const reimbursementClause = membershipCancellationReimbursementClause(
    resolveEnrollmentSavings(input.enrollmentSavings, skTier),
  );

  layout.drawHeading("Terms — Cancellation");
  layout.drawParagraph(
    input.enrollmentDisclosures?.cancellationSummary ??
      (reimbursementClause || "Cancel with 30 days written notice."),
    { size: 8, lineHeight: 12 },
  );
  if (input.enrollmentDisclosures) {
    layout.drawHeading("Terms — Renewal & Rate Changes");
    layout.drawParagraph(input.enrollmentDisclosures.renewalSummary, {
      size: 8,
      lineHeight: 12,
    });
    layout.drawParagraph(input.enrollmentDisclosures.rateChangeSummary, {
      size: 8,
      lineHeight: 12,
    });
  }

  layout.drawHeading("Terms — Add-On Service Discount");
  layout.drawParagraph(
    ADDON_DISCOUNT_FINE_PRINT.replace(/^ADD-ON SERVICE DISCOUNT\s*\n+/i, "").trim(),
    { size: 8, lineHeight: 12 },
  );

  const signaturePlacement = layout.reserveSignatureBlock("Member signature");

  return { pdfDoc, signaturePlacement };
}

async function buildProgrammaticOneTimeAgreement(
  input: GenerateSignedPDFInput,
): Promise<{ pdfDoc: PDFDocument; signaturePlacement: SignaturePlacement }> {
  const visitPrice = input.monthlyPrice ?? 0;

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const layout = new AgreementPdfLayout(pdfDoc, font, fontBold);

  layout.drawParagraph(ONE_TIME_AGREEMENT_TITLE.toUpperCase(), {
    size: 14,
    bold: true,
  });
  layout.gap(6);
  layout.drawParagraph(`Client: ${input.memberName}`);
  layout.drawParagraph(`Property: ${input.propertyName}`);
  layout.drawParagraph(`Signed: ${formatSignedDateTime(input.signedAt)}`);

  layout.drawHeading("One-Time Service — Not a Membership");
  layout.drawParagraph(
    "This agreement covers a single scheduled visit only. No recurring membership, member portal access, priority booking, or add-on discounts are included unless you separately enroll in a membership plan.",
    { size: 9 },
  );

  layout.drawHeading("Scope of Work");
  for (const item of ONE_TIME_SERVICE_SCOPE) {
    layout.drawBullet(item);
  }

  layout.drawHeading("Visit Price");
  layout.drawParagraph(formatAgreementDollars(visitPrice), { bold: true });
  layout.drawParagraph("Payment: Due per booking terms agreed at scheduling.");

  layout.drawHeading("7-Day Workmanship Guarantee");
  layout.drawParagraph(
    "If you are not satisfied with workmanship on the completed visit, contact us within seven (7) days and we will make it right.",
    { size: 9 },
  );

  layout.drawHeading("Exclusions");
  layout.drawParagraph("  —  No RainBlock or Hard Water unless explicitly quoted", {
    size: 9,
  });
  layout.drawParagraph("  —  No member pricing on future add-on services", { size: 9 });
  layout.drawParagraph("  —  No automatic rebooking or recurring billing", { size: 9 });

  const signaturePlacement = layout.reserveSignatureBlock("Client signature");

  return { pdfDoc, signaturePlacement };
}

async function embedSignatureOnPage(
  pdfDoc: PDFDocument,
  pageIndex: number,
  input: GenerateSignedPDFInput,
  coords: SignaturePlacement,
) {
  const pages = pdfDoc.getPages();
  const resolvedIndex =
    pageIndex < 0 ? pages.length - 1 : Math.min(pageIndex, pages.length - 1);
  const page = pages[resolvedIndex];
  if (!page) return;

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const formattedDate = formatSignedDateTime(input.signedAt);

  page.drawText(`Printed name: ${input.memberName}`, {
    x: coords.nameX,
    y: coords.nameY,
    size: 10,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });

  page.drawText(`Signed: ${formattedDate}`, {
    x: coords.dateX,
    y: coords.dateY,
    size: 10,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });

  const decoded = decodeSignatureDataUrl(input.signatureDataUrl);
  if (!decoded || decoded.bytes.byteLength === 0) {
    throw new Error("Invalid or empty signature image");
  }

  const signatureImage =
    decoded.mime === "jpeg"
      ? await pdfDoc.embedJpg(decoded.bytes)
      : await pdfDoc.embedPng(decoded.bytes);

  page.drawImage(signatureImage, {
    x: coords.sigX,
    y: coords.sigY,
    width: coords.sigW,
    height: coords.sigH,
  });
}

export async function generateSignedPDF(
  input: GenerateSignedPDFInput,
): Promise<Uint8Array> {
  const agreementKind = input.agreementKind ?? "membership";

  if (agreementKind === "one_time") {
    const templateBytes = await loadTemplateBytes("one_time", "biannual");
    if (templateBytes) {
      const pdfDoc = await PDFDocument.load(templateBytes);
      const placement = {
        ...TEMPLATE_SIGNATURE_PLACEMENT.biannual,
        pageIndex: pdfDoc.getPageCount() - 1,
      };
      await embedSignatureOnPage(pdfDoc, placement.pageIndex, input, placement);
      return pdfDoc.save();
    }

    const built = await buildProgrammaticOneTimeAgreement(input);
    await embedSignatureOnPage(
      built.pdfDoc,
      built.signaturePlacement.pageIndex,
      input,
      built.signaturePlacement,
    );
    return built.pdfDoc.save();
  }

  const skTier = normalizeToSqueegeeKingTier(
    input.agreementTier ?? input.tier ?? "quarterly",
  );
  // Personalized visit schedules need their complete scope rendered into the
  // agreement, so use the programmatic document instead of a static template.
  const templateBytes = input.carePlan
    ? null
    : await loadTemplateBytes("membership", skTier);

  if (templateBytes) {
    const pdfDoc = await PDFDocument.load(templateBytes);
    const placement = {
      ...TEMPLATE_SIGNATURE_PLACEMENT[skTier],
      pageIndex: pdfDoc.getPageCount() - 1,
    };
    await embedSignatureOnPage(pdfDoc, placement.pageIndex, input, placement);
    return pdfDoc.save();
  }

  const built = await buildProgrammaticAgreement(input, skTier);
  await embedSignatureOnPage(
    built.pdfDoc,
    built.signaturePlacement.pageIndex,
    input,
    built.signaturePlacement,
  );
  return built.pdfDoc.save();
}

/** Same personalized terms as the signed native PDF, without signature evidence. */
export async function generateEnrollmentAgreementPreviewPDF(
  input: Omit<GenerateSignedPDFInput, "signatureDataUrl">,
): Promise<Uint8Array> {
  const skTier = normalizeToSqueegeeKingTier(
    input.agreementTier ?? input.tier ?? "quarterly",
  );
  const built = await buildProgrammaticAgreement(
    { ...input, signatureDataUrl: "" },
    skTier,
    true,
  );
  return built.pdfDoc.save();
}
