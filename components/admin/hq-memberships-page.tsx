"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";
import { AddMemberAddonButton } from "@/components/admin/add-member-addon-modal";
import { ArchiveMembershipButton } from "@/components/admin/archive-membership-modal";
import { HqFounderNav } from "@/components/admin/hq-founder-nav";
import { PaymentSetupEmailButton } from "@/components/admin/payment-setup-email-button";
import { ScheduleMembershipButton } from "@/components/admin/schedule-membership-modal";
import { AmbientStage } from "@/components/craft/ambient-stage";
import { GlassCard } from "@/components/craft/glass-card";
import { MotionReveal } from "@/components/craft/motion-reveal";
import type { summarizeQualifiedMemberships } from "@/lib/admin/business-pulse";
import { jobberHandoffHref } from "@/lib/care-operations/jobber-handoff-navigation";
import { memberNextServiceLabel } from "@/lib/admin/hq-member-next-service";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import { useAdminUnlockedState } from "@/lib/admin/use-admin-unlocked-state";
import { craftEyebrow, craftHeading } from "@/lib/craft/tokens";
import type {
  HqJobberConnectionSummary,
  HqMembershipRow,
} from "@/app/api/admin/memberships/route";

const STATUS_TONE: Record<HqMembershipRow["status"], string> = {
  active: "text-emerald-300/90",
  scheduled: "text-emerald-300/90",
  signed: "text-accent",
  "needs card": "text-amber-300/90",
  "needs scheduling": "text-amber-300/90",
  attention: "text-red-400/90",
  cancelled: "text-muted/60",
};

const STATUS_PRIORITY: Record<HqMembershipRow["status"], number> = {
  "needs scheduling": 0,
  attention: 1,
  "needs card": 2,
  signed: 3,
  active: 4,
  scheduled: 5,
  cancelled: 6,
};

function money(n: number | null): string {
  return typeof n === "number"
    ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
    : "unknown";
}

function formatVisitDate(value: string): string {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  });
}

function formatPlanYear(row: HqMembershipRow): string {
  return `${formatVisitDate(row.planYearStart)} – ${formatVisitDate(row.planYearEnd)}`;
}

function visitProgressLabel(row: HqMembershipRow): string {
  const required = row.visitsPerYear;
  if (!required) return "Annual visit count needs setup";
  const covered = row.visitsCompletedThisYear + row.visitsScheduledThisYear;
  return `${Math.min(covered, required)} of ${required} plan visits confirmed`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <GlassCard tone="subtle" padding="sm">
      <p className="text-[10px] uppercase tracking-[0.2em] text-muted">{label}</p>
      <p className="mt-2 font-serif text-2xl font-light tabular-nums text-foreground">{value}</p>
    </GlassCard>
  );
}

export function HqMembershipsPage() {
  const [unlocked, setUnlocked] = useAdminUnlockedState();

  if (!unlocked) {
    return <AdminPinGate onUnlock={() => setUnlocked(true)} />;
  }

  return <HqMembershipsContent />;
}

function HqMembershipsContent() {
  const [rows, setRows] = useState<HqMembershipRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [totalAddonRevenue, setTotalAddonRevenue] = useState(0);
  const [jobberConnection, setJobberConnection] =
    useState<HqJobberConnectionSummary | null>(null);
  const [scheduleAvailable, setScheduleAvailable] = useState(false);
  const [activePlanSummary, setActivePlanSummary] = useState<ReturnType<typeof summarizeQualifiedMemberships> | null>(null);

  const loadMemberships = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/memberships", {
        headers: getAdminRequestHeaders(),
        cache: "no-store",
      });
      const body = (await response.json().catch(() => null)) as {
        rows?: HqMembershipRow[];
        activePlanSummary?: ReturnType<typeof summarizeQualifiedMemberships>;
        totalAddonRevenue?: number;
        jobberConnection?: HqJobberConnectionSummary | null;
        error?: string;
        scheduleAvailable?: boolean;
      } | null;
      if (!response.ok) {
        const detail = body?.error ?? response.statusText;
        throw new Error(`${response.status} ${detail}`);
      }
      setRows(body?.rows ?? []);
      setActivePlanSummary(body?.activePlanSummary ?? null);
      setScheduleAvailable(body?.scheduleAvailable === true);
      setTotalAddonRevenue(body?.totalAddonRevenue ?? 0);
      setJobberConnection(body?.jobberConnection ?? null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadMemberships(), 0);
    const refresh = () => {
      if (document.visibilityState === "visible") void loadMemberships();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadMemberships]);

  const visibleRows = rows
    .filter((row) => row.rawStatus !== "cancelled")
    .sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);
  const live = visibleRows;
  const active = live.filter(
    (r) => r.status === "active" || r.status === "scheduled" || r.status === "needs scheduling",
  );
  const propertiesWithVisit = active.filter((r) => r.nextServiceEvidence.kind === "property_booking" || r.nextServiceEvidence.kind === "membership_booking");
  const needsScheduling = live.filter((r) => r.schedulingIssue != null && r.nextServiceEvidence.kind !== "property_booking");
  const now = new Date();
  const thisMonth = live
    .filter((r) => {
      if (!r.nextServiceMonth) return false;
      const [year, month] = r.nextServiceMonth.split("-");
      if (!year || !month) return false;
      return (
        Number(year) === now.getFullYear() &&
        Number(month) === now.getMonth() + 1
      );
    })
    .reduce((sum, r) => sum + (r.visitPrice ?? 0), 0);

  return (
    <AmbientStage className="px-4 py-10 text-foreground sm:px-6 sm:py-12">
      <div className="relative mx-auto max-w-6xl">
        <HqFounderNav />
        <MotionReveal className="mb-10 mt-10">
          <p className={craftEyebrow}>Membership command center</p>
          <h1 className={`${craftHeading} mt-3 text-3xl sm:text-4xl`}>The book of members.</h1>
          <p className="mt-4 max-w-2xl text-sm leading-[1.65] text-muted">
            Every real membership on file, what it is worth, and who needs
            action. No projections, no demo data.
          </p>
        </MotionReveal>

        {notice ? (
          <div className="mb-6 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
            {notice}
          </div>
        ) : null}

        {jobberConnection?.status === "refresh_required" ? (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            <span>
              Jobber needs one fresh authorization. Dates below remain last-known
              until the live sync reconnects.
            </span>
            <Link
              href="/hq/jobber?returnTo=%2Fhq%2Fmemberships"
              className="font-medium text-amber-50 underline underline-offset-4"
            >
              Reconnect Jobber
            </Link>
          </div>
        ) : null}

        {!loading && !error && visibleRows.length > 0 && !scheduleAvailable ? (
          <p role="status" className="mb-6 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            The Jobber schedule is stale or incomplete. Don’t rebook based on this screen until the schedule refreshes.
          </p>
        ) : null}
        {loading ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : error ? (
          <p className="text-sm text-red-500">{error}</p>
        ) : visibleRows.length === 0 ? (
          <GlassCard tone="subtle" motion="rise" className="px-6 py-14 text-center">
            <p className="font-serif text-2xl font-light text-foreground/90">
              No memberships on file yet.
            </p>
            <p className="mt-3 text-sm text-muted">
              Signed agreements create membership records here automatically.
            </p>
          </GlassCard>
        ) : (
          <>
            {needsScheduling.length > 0 ? (
              <GlassCard
                tone="subtle"
                motion="rise"
                className="mb-8 border-amber-300/20 bg-amber-300/[0.045]"
              >
                <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.2em] text-amber-200/80">
                      Scheduling reminder
                    </p>
                    <h2 className="mt-2 font-serif text-2xl font-light text-foreground">
                      {needsScheduling.length} {needsScheduling.length === 1 ? "membership" : "memberships"} to review
                    </h2>
                    <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                      Check the property link and schedule before creating a new booking.
                      A Jobber property visit is not automatically a membership visit.
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border border-emerald-300/20 bg-emerald-300/[0.05] px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-emerald-200/80">
                    Jobber schedule checked
                  </span>
                </div>
                <div className="mt-5 grid gap-3 border-t border-amber-300/10 pt-5 sm:grid-cols-2">
                  {needsScheduling.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-col gap-3 rounded-2xl border border-white/[0.06] bg-background/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {row.customerName}
                        </p>
                        <p className="mt-1 truncate text-xs text-muted">{row.address}</p>
                        <p className="mt-1 text-[11px] text-amber-100/70">
                          {row.schedulingIssue === "jobber_property_not_linked"
                            ? "Booked in Jobber? Pair this property so HQ can see it."
                            : "No future Jobber visit is currently visible."}
                        </p>
                      </div>
                      {row.schedulingIssue === "jobber_property_not_linked" ? (
                        <Link
                          href={jobberHandoffHref(row.id, "property")}
                          className="shrink-0 text-xs text-accent underline-offset-2 hover:underline"
                        >
                          Pair in Jobber
                        </Link>
                      ) : (
                        <ScheduleMembershipButton
                          row={row}
                          onScheduled={(message) => {
                            setNotice(message);
                            void loadMemberships();
                          }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </GlassCard>
            ) : null}

            <div className="mb-10 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Active plans" value={activePlanSummary ? String(activePlanSummary.activeMembers) : "—"} />
              <Stat label="Upcoming Jobber visit" value={scheduleAvailable ? String(propertiesWithVisit.length) : "—"} />
              <Stat label="Schedule review" value={scheduleAvailable ? String(needsScheduling.length) : "—"} />
              <Stat label="Active annual plan value" value={activePlanSummary ? money(activePlanSummary.activeArrCents / 100) : "—"} />
              <Stat label="This month" value={thisMonth > 0 ? money(thisMonth) : "—"} />
              <Stat label="Add-on revenue" value={totalAddonRevenue > 0 ? money(totalAddonRevenue) : "—"} />
              <Stat label="Bi-Annual" value={String(live.filter((r) => r.tier === "biannual").length)} />
              <Stat label="Quarterly" value={String(live.filter((r) => r.tier === "quarterly").length)} />
            </div>

            <div className="space-y-5">
              {visibleRows.map((row, index) => (
                <GlassCard key={row.id} tone="subtle" motion="rise" index={index}>
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <p className="font-medium text-foreground">
                        {row.customerName}
                        {row.founding && (
                          <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.18em] text-accent">
                            Founding
                          </span>
                        )}
                      </p>
                      <p className="mt-1 text-sm text-muted">{row.address}</p>
                    </div>
                    <span
                      className={`font-mono text-[11px] uppercase tracking-[0.18em] ${row.nextServiceEvidence.kind === "property_booking" ? STATUS_TONE.scheduled : STATUS_TONE[row.status]}`}
                    >
                      {row.nextServiceEvidence.kind === "property_booking"
                        ? "Jobber visit booked"
                        : !scheduleAvailable && (row.status === "needs scheduling" || row.status === "scheduled")
                          ? "schedule unavailable"
                          : row.status}
                    </span>
                  </div>
                  <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border/30 pt-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
                    {(
                      [
                        ["Plan", row.planLabel],
                        ["Visit price", money(row.visitPrice)],
                        ["Visits / yr", row.visitsPerYear ? String(row.visitsPerYear) : "unknown"],
                        ["Yearly value", money(row.yearlyValue)],
                        ["Add-on revenue", money(row.lifetimeAddonRevenue)],
                        ["Member savings", money(row.lifetimeMemberSavings)],
                        [
                          "Payment",
                          row.paymentRail === "manual_cash_check"
                            ? "Cash / check"
                            : row.cardOnFile
                              ? "Stripe card on file"
                              : "Stripe setup needed",
                        ],
                      ] as Array<[string, string]>
                    ).map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-[10px] uppercase tracking-[0.16em] text-muted/80">{k}</dt>
                        <dd className="mt-1 text-foreground/90">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className={`mt-5 rounded-2xl border px-4 py-3 ${row.nextServiceEvidence.kind === "property_booking" || row.nextServiceEvidence.kind === "membership_booking" ? "border-emerald-300/25 bg-emerald-300/[0.06]" : "border-border/60 bg-background/25"}`}>
                    <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">
                      {row.nextServiceEvidence.kind === "property_booking" ? "Upcoming Jobber booking at this property" : "Next service"}
                    </p>
                    <p className="mt-1 text-sm font-medium text-foreground">
                      {memberNextServiceLabel(row.nextServiceEvidence, row.nextServiceTimeWindow)}
                    </p>
                    {row.nextServiceEvidence.kind === "property_booking" ? (
                      <p className="mt-1 text-xs text-muted">Already on the calendar. Check whether it covers the plan before booking another visit.</p>
                    ) : null}
                  </div>
                  <div className="mt-3 rounded-2xl border border-white/[0.06] bg-background/25 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-accent/80">
                          Current plan year · Verified visits
                        </p>
                        <p className="mt-1 text-sm font-medium text-foreground/90">
                          {scheduleAvailable ? visitProgressLabel(row) : "Schedule unavailable"}
                        </p>
                        <p className="mt-1 text-xs text-muted">
                          {formatPlanYear(row)}
                        </p>
                      </div>
                      <div className="flex gap-4 text-right text-xs">
                        <div>
                          <p className="text-muted">Done</p>
                          <p className="mt-1 font-mono text-foreground">
                            {scheduleAvailable ? row.visitsCompletedThisYear : "—"}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted">Linked &amp; booked</p>
                          <p className="mt-1 font-mono text-emerald-200">
                            {scheduleAvailable ? row.visitsScheduledThisYear : "—"}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted">Unconfirmed</p>
                          <p className="mt-1 font-mono text-amber-200">
                            {scheduleAvailable ? row.visitsStillToBook ?? "?" : "—"}
                          </p>
                        </div>
                      </div>
                    </div>
                    {scheduleAvailable && row.upcomingVisits.length > 0 ? (
                      <div className="mt-4 grid gap-2 border-t border-white/[0.05] pt-4 sm:grid-cols-2">
                        {row.upcomingVisits.slice(0, 4).map((visit, visitIndex) => (
                          <div
                            key={visit.id}
                            className="rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-2.5"
                          >
                            <p className="text-xs font-medium text-foreground/90">
                              Visit {visitIndex + 1} · {formatVisitDate(visit.scheduledAt)}
                            </p>
                            <p className="mt-1 text-[11px] text-muted">
                              {[visit.serviceLabel, visit.timeWindow]
                                .filter(Boolean)
                                .join(" · ") || "Jobber visit"}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-4 border-t border-white/[0.05] pt-4 text-xs text-muted">
                        {!scheduleAvailable
                          ? "Plan-year visit progress is unavailable until the schedule refreshes."
                          : row.nextServiceEvidence.kind === "property_booking"
                            ? "The booking above is not linked to this plan yet."
                            : row.visitsStillToBook === 0
                          ? "This plan year is fully covered."
                          : row.schedulingIssue === "jobber_property_not_linked"
                            ? "Connect the matching Jobber property to reveal booked visits."
                            : "No future membership visit is linked. Check Jobber before booking."}
                      </p>
                    )}
                  </div>
                  <div className="mt-5 flex flex-wrap items-center gap-4 border-t border-border/30 pt-4">
                    {row.portalPath ? (
                      <Link
                        href={row.portalPath}
                        className="text-xs text-accent underline-offset-2 hover:underline"
                      >
                        Open portal
                      </Link>
                    ) : (
                      <span className="text-xs text-muted/60">Portal: needs setup</span>
                    )}
                    <span className="text-xs text-muted/60">
                      {row.paymentRail === "manual_cash_check"
                        ? "Owner-approved cash/check account"
                        : `Stripe: ${row.stripeCustomer ? "customer linked" : "not linked"}`}
                    </span>
                    {row.agreementId ? (
                      <span className="font-mono text-xs text-muted/60">
                        Agreement {row.agreementId.slice(0, 8)}
                      </span>
                    ) : (
                      <span className="text-xs text-muted/60">Agreement: unknown</span>
                    )}
                    {!row.cardOnFile && row.paymentRail === "stripe_card" ? (
                      <PaymentSetupEmailButton
                        membershipId={row.id}
                        canSend={Boolean(row.agreementId)}
                        onAccepted={(message) => {
                          setNotice(message);
                          void loadMemberships();
                        }}
                      />
                    ) : null}
                    <AddMemberAddonButton
                      row={row}
                      onRecorded={(message) => {
                        setNotice(message);
                        void loadMemberships();
                      }}
                    />
                    <ScheduleMembershipButton
                      row={row}
                      onScheduled={(message) => {
                        setNotice(message);
                        void loadMemberships();
                      }}
                    />
                    <ArchiveMembershipButton
                      row={row}
                      onArchived={(message) => {
                        setNotice(message);
                        void loadMemberships();
                      }}
                    />
                  </div>
                </GlassCard>
              ))}
            </div>
          </>
        )}
      </div>
    </AmbientStage>
  );
}
