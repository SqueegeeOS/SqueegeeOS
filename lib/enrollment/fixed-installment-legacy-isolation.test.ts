import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import type { EnrollmentPacketRow } from "./types";

const spies = vi.hoisted(() => ({
  stripe: vi.fn(),
  supabase: vi.fn(),
  mail: vi.fn(),
  loadMembership: vi.fn(),
}));
vi.mock("@/lib/persistence/supabase/client", () => ({ createServiceRoleSupabaseClient: spies.supabase }));
vi.mock("@/lib/stripe/server", () => ({ getStripe: spies.stripe }));
vi.mock("@/lib/communications/providers/resend-email", () => ({ sendResendEmail: spies.mail }));
vi.mock("@/lib/membership/load-membership-for-payment", () => ({ loadMembershipForPayment: spies.loadMembership }));

import { createEnrollmentStripeHandoff } from "./stripe-handoff";
import { reconcileEnrollmentSetupIntent } from "./reconcile-stripe-setup";

const packet = {
  membership_id: "member", presentation_id: "presentation", payment_rail: "stripe_card",
  document_snapshot: { payment: { rail: "stripe_card", fixedInstallments: {} } },
} as unknown as EnrollmentPacketRow;

describe("existing service-month billing never handles monthly enrollment", () => {
  it("blocks a monthly packet from the legacy hosted checkout before any database or provider write", async () => {
    await expect(createEnrollmentStripeHandoff({ packet, membershipId: "member" }))
      .rejects.toThrow("cannot use the service-month card setup");
    expect(spies.supabase).not.toHaveBeenCalled();
    expect(spies.mail).not.toHaveBeenCalled();
    expect(spies.stripe).not.toHaveBeenCalled();
  });
  it("blocks a monthly packet from legacy card completion before activating or mutating the customer's default", async () => {
    spies.supabase.mockReturnValueOnce({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: packet, error: null }) }) }) }),
    });
    const intent = { status: "succeeded", customer: "cus_test", payment_method: "pm_test", metadata: {
      homeatlas_operation: "membership_enrollment_setup", homeatlas_enrollment_packet_id: "packet",
      membership_id: "member", presentation_id: "presentation",
    } } as unknown as Stripe.SetupIntent;
    await expect(reconcileEnrollmentSetupIntent(intent)).rejects.toThrow("cannot activate through service-month reconciliation");
    expect(spies.loadMembership).not.toHaveBeenCalled();
    expect(spies.stripe).not.toHaveBeenCalled();
    expect(spies.mail).not.toHaveBeenCalled();
  });
});
