// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import HqTodayPage from "@/app/hq/today/page";
import { summarizeJobberTodayVisits, type JobberTodayData, type JobberTodayVisit } from "@/lib/care-operations/jobber-today-types";
import { EMPTY_TECHNICIAN_JOB_CLOCK } from "@/lib/field-operations/technician-job-clock";

const { unlocked } = vi.hoisted(() => ({ unlocked: vi.fn() }));
vi.mock("@/lib/admin/use-admin-unlocked-state", () => ({
  useAdminUnlockedState: () => [unlocked(), vi.fn()],
}));
vi.mock("@/components/admin/admin-pin-gate", () => ({ AdminPinGate: () => createElement("p", null, "Owner PIN") }));
vi.mock("@/components/admin/admin-company-snapshot", () => ({ AdminCompanySnapshot: () => null }));
vi.mock("@/components/admin/hq-founder-nav", () => ({ HqFounderNav: () => null }));
vi.mock("@/components/admin/field-closeout-review", () => ({ FieldCloseoutReview: () => null }));
vi.mock("@/components/admin/technician-issue-queue", () => ({ TechnicianIssueQueue: () => null }));
vi.mock("@/components/craft/motion-reveal", () => ({ MotionReveal: "div" }));
vi.mock("@/components/craft/ambient-stage", () => ({ AmbientStage: "main" }));
vi.mock("next/link", () => ({ default: "a" }));

const at = "2026-05-20T17:00:00.000Z";
const start = "2026-05-20T16:00:00.000Z";
const base: JobberTodayVisit = {
  projectionId: "example-route-visit", externalVisitId: "example-visit",
  clientName: "Example account", title: "Example window visit", jobNumber: 7,
  visitStatus: "UPCOMING", jobStatus: "upcoming", scheduledStart: start, scheduledEnd: null,
  isComplete: false, assignedUsers: [], assignmentReadState: "available",
  scopeItems: [], scopeReadState: "available", propertyLabel: null,
  jobberPropertyWebUri: null, jobberClientWebUri: null,
  homeAtlasPropertyId: null, homeAtlasAppointmentId: null, homeAtlasFieldAssignmentId: "example-assignment",
  homeAtlasAssignedTechnicianId: "example-tech", homeAtlasAssignedTechnicianName: "Example technician",
  homeAtlasMembershipId: null, homeAtlasPortalPath: null,
  homeAtlasFieldRecordCount: 0, homeAtlasLatestFieldRecordAt: null, homeAtlasLatestFieldRecordBy: null,
  homeAtlasCustomerVisibleRecordCount: 0, homeAtlasOpenFollowUpCount: 0, homeAtlasFieldCustomerSummary: null,
  homeAtlasFieldInternalNote: null, homeAtlasFieldScopeException: null, homeAtlasFieldPhotoCount: 0,
  homeAtlasFieldStage: "service_started", homeAtlasFieldStageAt: start, homeAtlasFieldStageBy: null,
  homeAtlasFieldEventCount: 0, homeAtlasIndependenceReview: null,
  homeAtlasJobClock: { ...EMPTY_TECHNICIAN_JOB_CLOCK, state: "running", startedAt: start },
};

function fixture(visit: JobberTodayVisit, photosAvailable = true): JobberTodayData {
  return {
    calendarDate: "2026-05-20", timezone: "America/Los_Angeles", connected: true,
    connectionStatus: "connected", accountName: "Fixture", lastSyncedAt: at, loadedAt: new Date().toISOString(),
    fieldRecordStatusAvailable: photosAvailable, fieldEventStatusAvailable: true, jobClockStatusAvailable: true,
    independenceReviewStatusAvailable: false, summary: summarizeJobberTodayVisits([visit]), visits: [visit], fieldFollowUps: [],
  };
}

async function withPage(owner: boolean, check: (root: HTMLElement, request: ReturnType<typeof vi.fn>, setNext: (next: () => Response) => void, setHidden: (value: boolean) => void) => Promise<void>) {
  unlocked.mockReturnValue(owner);
  vi.useFakeTimers();
  vi.setSystemTime(at);
  let next = () => Response.json(fixture(base));
  let hidden = false;
  const getter = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const request = vi.fn(async () => next());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(HqTodayPage)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await check(container, request, (value) => { next = value; }, (value) => { hidden = value; });
  } finally {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
    vi.useRealTimers();
    getter.mockRestore();
  }
}

const panel = (container: HTMLElement) => container.querySelector('[aria-labelledby="today-field-activity"]');
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe("HQ Today live jobs", () => {
  it("ticks locally, then reads photo and clock-out changes without writing or syncing Jobber", async () => {
    await withPage(true, async (container, request, setNext) => {
      expect(panel(container)?.textContent).toContain("Clocked in");
      expect(panel(container)?.textContent).toContain("No field photos uploaded yet");
      expect(panel(container)?.querySelector('[role="timer"]')?.textContent).toBe("01:00:00");
      await tick(1_000);
      expect(panel(container)?.querySelector('[role="timer"]')?.textContent).toBe("01:00:01");
      expect(request).toHaveBeenCalledTimes(1);
      setNext(() => Response.json(fixture({
        ...base, homeAtlasFieldPhotoCount: 2,
        homeAtlasJobClock: { ...base.homeAtlasJobClock, state: "finished", endedAt: at },
      })));
      await tick(29_000);
      expect(panel(container)?.textContent).toContain("Clocked out");
      expect(panel(container)?.textContent).toContain("Out 10:00 AM");
      expect(panel(container)?.textContent).toContain("2 photos uploaded");
      expect(panel(container)?.querySelector('[role="timer"]')).toBeNull();
      expect(request).toHaveBeenCalledTimes(2);
      for (const [url, opts] of request.mock.calls as unknown as [string, RequestInit][]) {
        expect(url).toBe("/api/admin/care-operations/jobber/today");
        expect(opts.method).toBeUndefined();
      }
      const anchor = panel(container)?.querySelector("a")?.hash.slice(1);
      expect(container.querySelector('[id="' + anchor + '"]')).not.toBeNull();
    });
  });

  it("skips hidden polling, freezes stale clocks on failure, and recovers on next read", async () => {
    await withPage(true, async (container, request, setNext, setHidden) => {
      setHidden(true);
      await tick(30_000);
      expect(request).toHaveBeenCalledTimes(1);
      setNext(() => Response.json(null, { status: 503 }));
      setHidden(false);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(panel(container)?.textContent).toContain("Showing the last checked status");
      expect(panel(container)?.textContent).toContain("Open at last check");
      expect(panel(container)?.querySelector('[role="timer"]')).toBeNull();
      setNext(() => Response.json(fixture(base, false)));
      await tick(30_000);
      expect(panel(container)?.textContent).toContain("Field photo count unavailable");
      expect(panel(container)?.querySelector('[role="timer"]')).not.toBeNull();
    });
  });

  it("never fetches technician activity before owner unlock", async () => {
    await withPage(false, async (container, request) => {
      await tick(60_000);
      expect(container.textContent).toContain("Owner PIN");
      expect(panel(container)).toBeNull();
      expect(request).not.toHaveBeenCalled();
    });
  });
});
