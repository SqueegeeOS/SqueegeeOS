// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnrollmentHandoffPage } from "@/components/enrollment/enrollment-handoff-page";
import type { PublicEnrollmentStatus } from "./public-status";

vi.mock("@/components/agreement/agreement-signature-pad", () => ({
  AgreementSignaturePad: ({ onSigned }: { onSigned: (value: string) => void }) =>
    React.createElement("button", { onClick: () => onSigned("test-signature") }, "Draw test signature"),
}));
const cardUrl = "https://checkout.stripe.com/c/pay/test";
const base: PublicEnrollmentStatus = {
  customerFirstName: "Test", maskedEmail: "t••@example.com", reminderPhoneLast4: null,
  propertyAddress: "Test address", planName: "Test plan", cadence: "Quarterly",
  firstVisitPriceCents: 120000, recurringVisitPriceCents: 120000, agreementSummary: null,
  paymentRail: "stripe_card", signatureProvider: "homeatlas_native", status: "signature_sent",
  agreementComplete: false, signingAvailable: true, paymentComplete: false,
  paymentUrl: null, paymentUrlExpiresAt: null, portalUrl: null, needsHelp: false, updatedAt: "",
};
const signed: PublicEnrollmentStatus = {
  ...base, status: "payment_sent", agreementComplete: true, signingAvailable: false,
};

describe("customer card setup handoff", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  function render(initialStatus: PublicEnrollmentStatus, paymentResult?: string) {
    act(() => root.render(React.createElement(EnrollmentHandoffPage, {
      token: "test-token", initialStatus, paymentResult,
    })));
  }

  it("shows the next step before signing, then brings the card button into focus without redirecting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ paymentUrl: cardUrl }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(base);
    expect(container.textContent).toContain("Step 1 of 2");
    expect(container.textContent).not.toContain("Agreement signed");
    act(() => Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Draw test signature",
    )!.click());
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    const signButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Sign and continue to card setup",
    )!;
    expect(signButton.disabled).toBe(false);
    await act(async () => signButton.click());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Step 2 of 2");
    expect(document.activeElement?.id).toBe("card-step-heading");
    expect(container.querySelector(`a[href="${cardUrl}"]`)?.textContent).toContain("Add my card securely");
    expect(container.textContent).not.toContain("Draw test signature");
  });

  it("offers an existing valid Stripe link when a signed customer returns", () => {
    render({ ...signed, paymentUrl: cardUrl });
    expect(container.querySelector(`a[href="${cardUrl}"]`)).not.toBeNull();
    expect(container.textContent).toContain("won’t be charged");
  });

  it.each([null, "https://example.com/card", "http://checkout.stripe.com/test"])(
    "never offers an unavailable or untrusted card link (%s)",
    (paymentUrl) => {
      render({ ...signed, paymentUrl });
      expect(container.textContent).toContain("unavailable or has expired");
      expect(container.textContent).not.toContain("Add my card securely");
    },
  );

  it("does not ask for a card again while Stripe confirms setup", () => {
    render({ ...signed, paymentUrl: cardUrl }, "success");
    expect(container.textContent).toContain("Confirming your card");
    expect(container.textContent).not.toContain("Add my card securely");
  });

  it("keeps card setup out of cash/check and completed enrollments", () => {
    render({ ...base, paymentRail: "manual_cash_check" });
    expect(container.textContent).not.toContain("Step 1 of 2");
    expect(container.textContent).not.toContain("Stripe to finish");
    act(() => root.render(React.createElement(EnrollmentHandoffPage, {
      key: "complete", token: "test-token",
      initialStatus: { ...signed, status: "portal_ready", paymentComplete: true, portalUrl: "/home/test" },
    })));
    expect(container.textContent).toContain("Open my home");
    expect(container.textContent).not.toContain("Step 2 of 2");
  });
});
