import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EnrollmentHandoffPage } from "@/components/enrollment/enrollment-handoff-page";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as review } from "@/app/api/admin/enrollment/preflight/route";
import { POST as send } from "@/app/api/admin/enrollment-packets/route";
const stubs = vi.hoisted(() => ({
  authorize: vi.fn(),
  getPresentation: vi.fn(),
  snapshot: vi.fn(),
  load: vi.fn(),
  readiness: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/lib/sales/sales-access", () => ({ authorizeSalesPresentationRequest: stubs.authorize }));
vi.mock("@/lib/presentations/repository", () => ({ getPresentation: stubs.getPresentation }));
vi.mock("@/lib/enrollment/document-snapshot", () => ({
  buildEnrollmentDocumentSnapshot: stubs.snapshot, enrollmentScopePlainText: () => "Example service scope",
}));
vi.mock("@/lib/enrollment/packet-status-server", () => ({ loadEnrollmentPacketStatus: stubs.load }));
vi.mock("@/lib/enrollment/readiness", () => ({ getEnrollmentReadiness: stubs.readiness }));
vi.mock("@/lib/enrollment/send-packet", () => ({ sendEnrollmentPacket: stubs.send }));
vi.mock("@/lib/enrollment/repair-recorded-native-enrollment", () => ({}));
vi.mock("@/lib/enrollment/release-control", () => ({}));

const body = {
  presentationId: "test-presentation",
  tier: "quarterly",
  firstVisitPrice: 630,
  recurringVisitPrice: 530,
  annualizedValue: 2260,
  salesContext: "remote",
  monthlyFirstChargeDate: "",
};
const request = (overrides = {}) => new Request("https://example.test/api", {
  method: "POST", body: JSON.stringify({ ...body, ...overrides }),
});

describe("HQ monthly installment draft entry points", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubs.authorize.mockResolvedValue({ kind: "admin" });
    stubs.getPresentation.mockResolvedValue({ id: body.presentationId });
    stubs.snapshot.mockReturnValue({
      customer: { name: "Test Customer", phone: "" },
      property: { fullAddress: "Test address" },
      plan: {
        annualizedValueCents: 226000,
        visits: [63000, 56500, 50000, 56500].map((priceCents) => ({ label: "Visit", notes: "", priceCents })),
      },
    });
  });
  it("shows the private draft without date, packet creation, or payment setup", async () => {
    const response = await review(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const result = await response.json();
    expect(result).not.toHaveProperty("report");
    expect(result.monthlyDraft.customerView.paymentUrl).toBeNull();
    expect(result.monthlyDraft.customerView.agreementSummary.annualTotalCents).toBe(226000);
    expect(result.monthlyDraft.payments[0]).toEqual({ date: null, amountCents: 18833 });
    expect(result.monthlyDraft.payments[11]).toEqual({ date: null, amountCents: 18837 });
    const html = renderToStaticMarkup(createElement(EnrollmentHandoffPage, {
      token: "preview",
      previewMode: true,
      initialStatus: result.monthlyDraft.customerView,
      monthlyReview: result.monthlyDraft,
    }));
    expect(html).toContain("First payment date: To be agreed before signing.");
    expect(html).toContain("$188.33");
    expect(html).toContain("$188.37");
    expect(html).toContain("A final agreement PDF is not available");
    expect(html).not.toContain('href="/api/enrollment/');
    expect(stubs.load).not.toHaveBeenCalled();
    expect(stubs.readiness).not.toHaveBeenCalled();
  });
  it("refuses a draft to a non-owner or with an impossible date", async () => {
    stubs.authorize.mockResolvedValueOnce({ kind: "sales_rep" });
    expect((await review(request())).status).toBe(403);
    expect((await review(request({ monthlyFirstChargeDate: "2027-02-30" }))).status).toBe(400);
  });
  it("cannot send or revise a draft even with a date", async () => {
    expect((await send(request({ monthlyFirstChargeDate: "2027-01-01" }))).status).toBe(409);
    expect((await send(request({ action: "revise_unsigned_native" }))).status).toBe(409);
    expect(stubs.send).not.toHaveBeenCalled();
  });
});
