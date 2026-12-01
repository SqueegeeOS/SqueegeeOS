// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import HqTodayPage from "@/app/hq/today/page";

const { ownerUnlocked } = vi.hoisted(() => ({ ownerUnlocked: vi.fn() }));
vi.mock("@/lib/admin/use-admin-unlocked-state", () => ({
  useAdminUnlockedState: () => [ownerUnlocked(), vi.fn()],
}));
vi.mock("@/components/admin/admin-pin-gate", () => ({
  AdminPinGate: () => createElement("p", null, "Owner PIN required"),
}));
vi.mock("@/components/admin/hq-founder-nav", () => ({ HqFounderNav: () => null }));
vi.mock("@/components/craft/motion-reveal", () => ({ MotionReveal: "div" }));
vi.mock("next/link", () => ({ default: "a" }));

async function withTodayPage(unlocked: boolean, snapshot: object | null, check: (container: HTMLDivElement, request: ReturnType<typeof vi.fn>) => void) {
  ownerUnlocked.mockReturnValue(unlocked);
  const request = vi.fn(async (url: unknown) => {
    if (url === "/api/admin/business-pulse?period=current_month" && snapshot) {
      return Response.json(snapshot);
    }
    return Response.json({ error: "Unavailable" }, { status: 503 });
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(HqTodayPage)); });
    check(container, request);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
}

describe("lifetime revenue on HQ Today", () => {
  it("shows the recorded Jobber and reviewed history total directly on the main page", async () => {
    await withTodayPage(true, {
      source: "supabase",
      sources: { jobber: { lastEventAt: new Date().toISOString() } },
      coverage: { membershipArr: false },
      recordedJobberWork: { amountCents: 125_075, jobCount: 3 },
      reviewedHousecallWork: { amountCents: 23_000, jobCount: 2 },
    }, (container) => {
      const plaque = container.querySelector('section[aria-labelledby="company-lifetime-revenue"]')!;
      expect(plaque.textContent).toContain("$1,480.75");
      expect(plaque.textContent).toContain("5 priced completed jobs");
      expect(plaque.querySelector('a[href="/hq/overview"]')?.textContent).toContain("View revenue breakdown");
      expect(plaque.closest("details")).toBeNull();
    });
  });

  it("does not render or fetch a private total before owner unlock", async () => {
    await withTodayPage(false, null, (container, request) => {
      expect(container.textContent).toContain("Owner PIN required");
      expect(container.textContent).not.toContain("Lifetime recorded revenue");
      expect(request).not.toHaveBeenCalled();
    });
  });

  it("shows unavailable instead of zero when the read fails", async () => {
    await withTodayPage(true, null, (container) => {
      const amount = container.querySelector('section[aria-labelledby="company-lifetime-revenue"] [aria-live]');
      expect(amount?.textContent).toBe("Unavailable");
    });
  });
});
