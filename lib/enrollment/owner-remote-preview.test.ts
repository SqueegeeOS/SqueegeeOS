import { describe, expect, it, vi } from "vitest";
import { createDefaultPresentation } from "@/lib/presentations/repository";
import { buildOwnerRemotePreview } from "./owner-remote-preview";
import { GET } from "@/app/hq/enrollment-preview/[presentationId]/agreement/route";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

function fixture() {
  return {
    ...createDefaultPresentation({ clientName: "Example Customer" }),
    clientAddress: "123 Example Street, Chico, CA 95928",
    clientEmail: "",
    tier: "biannual" as const,
    monthlyRate: 363,
    overrideTier: "biannual" as const,
    visitRateOverrides: { biannual: 363 },
    enrollmentSavings: 0,
  };
}

describe("owner remote enrollment preview", () => {
  it("matches the native agreement without a real recipient or payment URLs", () => {
    const preview = buildOwnerRemotePreview(fixture());
    expect(preview?.customerEmailOnFile).toBe(false);
    expect(preview?.status).toMatchObject({
      maskedEmail: "email not on file",
      firstVisitPriceCents: 36_300,
      recurringVisitPriceCents: 36_300,
      agreementSummary: { visitsPerYear: 2, annualTotalCents: 72_600 },
      paymentUrl: null,
      portalUrl: null,
    });
    expect(preview?.snapshot.disclosures.cancellationSummary).not.toMatch(/reimburse/);
  });

  it("does not let a preview replace a signed agreement", () => {
    expect(buildOwnerRemotePreview({ ...fixture(), status: "signed" })).toBeNull();
    expect(buildOwnerRemotePreview({ ...fixture(), agreementId: "test" })).toBeNull();
  });

  it("denies the owner PDF without an authenticated HQ session", async () => {
    const response = await GET(new Request("https://example.invalid"), {
      params: Promise.resolve({ presentationId: "00000000-0000-0000-0000-000000000001" }),
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
  });
});
