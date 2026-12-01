// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import NumbersPage from "@/app/hq/business-pulse/page";
import {
  buildBusinessPulseSnapshot,
  isBusinessPulsePeriod,
  resolveBusinessPulseRange,
} from "@/lib/admin/business-pulse";

const { ownerUnlocked } = vi.hoisted(() => ({ ownerUnlocked: vi.fn() }));
vi.mock("@/lib/admin/use-admin-unlocked-state", () => ({
  useAdminUnlockedState: () => [ownerUnlocked(), vi.fn()],
}));
vi.mock("@/components/admin/admin-pin-gate", () => ({
  AdminPinGate: () => createElement("p", null, "Owner PIN required"),
}));
vi.mock("@/components/admin/hq-founder-nav", () => ({ HqFounderNav: () => null }));
vi.mock("@/components/craft/ambient-stage", () => ({ AmbientStage: "main" }));
vi.mock("next/link", () => ({ default: "a" }));

async function withNumbersPage(
  unlocked: boolean,
  available: boolean,
  check: (container: HTMLDivElement, request: ReturnType<typeof vi.fn>) => Promise<void> | void,
) {
  ownerUnlocked.mockReturnValue(unlocked);
  const request = vi.fn(async (url: string) => {
    const period = new URL(url, "https://example.test").searchParams.get("period");
    if (!available || !isBusinessPulsePeriod(period)) return Response.json({ error: "Unavailable" }, { status: 503 });
    const now = new Date("2026-05-10T18:00:00Z");
    return Response.json({
      ...buildBusinessPulseSnapshot({
        range: resolveBusinessPulseRange(period, now), now,
        jobs: [], memberships: [], agreements: [], propertyLinks: [], billingCharges: [], addons: [], leads: [],
        jobberConnectionStatus: "connected", jobberLastSyncedAt: now.toISOString(),
        stripeConfigured: false, stripeLastEventAt: null, stripeProcessingErrors: 0, goHighLevelConfigured: false,
      }),
      recordedJobberWork: { amountCents: 135_075, jobCount: 4 },
      reviewedHousecallWork: { amountCents: 27_000, jobCount: 2 },
    });
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  vi.useFakeTimers();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(NumbersPage)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await check(container, request);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

const plaque = (container: HTMLElement) => container.querySelector('section[aria-labelledby="company-lifetime-revenue"]');
const amount = (container: HTMLElement) => plaque(container)?.querySelector("[aria-live]")?.textContent;

describe("lifetime recorded revenue on HQ Numbers", () => {
  it("shows the exact all-time total above the range controls without another request", async () => {
    await withNumbersPage(true, true, async (container, request) => {
      expect(amount(container)).toBe("$1,620.75");
      expect(plaque(container)?.textContent).toContain("6 priced completed jobs");
      expect(plaque(container)?.closest("details")).toBeNull();
      expect(plaque(container)?.querySelector('a[href="/hq/overview"]')).not.toBeNull();
      const range = container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!;
      expect(plaque(container)!.compareDocumentPosition(range) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(request).toHaveBeenCalledTimes(1);
      await act(async () => { range.click(); });
      expect(amount(container)).toBe("$1,620.75");
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(amount(container)).toBe("$1,620.75");
      expect(range.getAttribute("aria-pressed")).toBe("true");
      expect(request).toHaveBeenCalledTimes(2);
    });
  });

  it("never fetches or shows the plaque before owner unlock", async () => {
    await withNumbersPage(false, true, (container, request) => {
      expect(container.textContent).toContain("Owner PIN required");
      expect(plaque(container)).toBeNull();
      expect(request).not.toHaveBeenCalled();
    });
  });

  it("shows unavailable rather than a misleading zero on read failure", async () => {
    await withNumbersPage(true, false, (container) => {
      expect(amount(container)).toBe("Unavailable");
    });
  });
});
