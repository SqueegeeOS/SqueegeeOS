// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import MembershipsPage from "@/app/hq/memberships/page";

vi.mock("@/lib/admin/use-admin-unlocked-state", () => ({
  useAdminUnlockedState: () => [true, vi.fn()],
}));
vi.mock("@/components/admin/hq-founder-nav", () => ({ HqFounderNav: () => null }));
vi.mock("@/components/craft/motion-reveal", () => ({ MotionReveal: "div" }));
vi.mock("@/components/craft/glass-card", () => ({
  GlassCard: ({ children }: { children: React.ReactNode }) => createElement("div", null, children),
}));
vi.mock("@/components/admin/add-member-addon-modal", () => ({ AddMemberAddonButton: () => null }));
vi.mock("@/components/admin/archive-membership-modal", () => ({ ArchiveMembershipButton: () => null }));
vi.mock("@/components/admin/schedule-membership-modal", () => ({ ScheduleMembershipButton: () => null }));

it("shows an existing Jobber booking separately from unconfirmed membership slots", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    scheduleAvailable: true,
    rows: [{
      id: "synthetic-plan",
      customerName: "Example Member",
      address: "Example property",
      rawStatus: "active",
      status: "needs scheduling",
      planLabel: "Bi-Annual",
      visitsPerYear: 2,
      nextServiceEvidence: { kind: "property_booking", date: "2027-01-14" },
      nextServiceTimeWindow: "9:00 AM",
      schedulingIssue: "no_upcoming_visit",
      upcomingVisits: [],
      visitsCompletedThisYear: 0,
      visitsScheduledThisYear: 0,
      visitsStillToBook: 2,
      planYearStart: "2026-07-14T15:00:00Z",
      planYearEnd: "2027-07-14T15:00:00Z",
    }],
  })));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(MembershipsPage)));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const copy = container.textContent ?? "";
    expect(copy).toContain("Jobber visit booked");
    expect(copy).toContain("Jan 14, 2027 · 9:00 AM");
    expect(copy).toContain("0 of 2 plan visits confirmed");
    expect(copy).not.toContain("No future membership visit is linked");
    expect(copy).not.toContain("membership to review");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
