import type { RecurringMembershipValueRow } from "@/lib/admin/compute-membership-yearly-value";
import { NextResponse } from "next/server";
import {
  earliestLinkedPropertyBooking,
  memberScheduleAvailable,
  nextServiceEvidence,
  type NextServiceEvidence,
} from "@/lib/admin/hq-member-next-service";
import { formatBusinessCalendarDate } from "@/lib/admin/company-business-timezone";
import { authorizeAdminRequest } from "@/lib/admin/server-auth";
import { summarizeQualifiedMemberships } from "@/lib/admin/business-pulse";
import { computeMembershipYearlyValue } from "@/lib/admin/compute-membership-yearly-value";
import {
  parseTimeWindowFromNotes,
} from "@/lib/admin/schedule-membership-service";
import { isCloudPersistenceConnected } from "@/lib/persistence/config";
import { createServerSupabaseClient } from "@/lib/persistence/supabase/client";
import { isMissingColumnError } from "@/lib/persistence/queries/load-membership-portal-row";
import { MEMBER_ADDON_REVENUE_STATUSES } from "@/lib/persistence/types/member-addon";
import {
  resolveHqMembershipDisplayStatus,
  resolveMembershipLifecycle,
  type HqMembershipDisplayStatus,
  type MembershipLifecycleState,
} from "@/lib/membership/membership-status";
import {
  AUTHORITATIVE_APPOINTMENT_MATCH_STATE,
  AUTHORITATIVE_APPOINTMENT_PROVENANCE_STATES,
  AUTHORITATIVE_APPOINTMENT_PROVIDER,
  AUTHORITATIVE_APPOINTMENT_VERIFICATION_STATE,
} from "@/lib/care-operations/model";
import { readJobberConnectionStatus } from "@/lib/care-operations/jobber-connection-store";
import { JOBBER_CONNECTION_ID } from "@/lib/care-operations/jobber-oauth-config";
import {
  selectLinkedMembershipJobberVisits,
  selectPairedJobberNextVisit,
  type HqJobberMembershipJobLink,
  type HqJobberPropertyLink,
  type HqJobberVisitProjection,
} from "@/lib/care-operations/jobber-hq-schedule";
import {
  buildJobberPortalTimeWindow,
  jobberVisitAppointmentStatus,
} from "@/lib/care-operations/jobber-portal-appointments";
import {
  buildMembershipAnnualVisitProgress,
  type MembershipVisitProgressInput,
} from "@/lib/membership/annual-visit-progress";

export interface HqJobberConnectionSummary {
  status: "connected" | "refresh_required" | "disconnected" | "error" | "not_connected";
  lastVerifiedAt: string | null;
  lastRefreshedAt: string | null;
  lastErrorCode: string | null;
}

export interface HqMembershipRow {
  id: string;
  customerName: string;
  address: string;
  planLabel: string;
  tier: "biannual" | "triannual" | "quarterly" | "unknown";
  status: HqMembershipDisplayStatus;
  lifecycleState: MembershipLifecycleState;
  rawStatus: string;
  visitPrice: number | null;
  visitsPerYear: number | null;
  yearlyValue: number | null;
  cardOnFile: boolean;
  paymentRail: "stripe_card" | "manual_cash_check";
  stripeCustomer: boolean;
  nextServiceMonth: string | null;
  nextServiceEvidence: NextServiceEvidence;
  nextServiceDate: string | null;
  nextServiceTimeWindow: string | null;
  nextServiceSource:
    | "verified_jobber_appointment"
    | "paired_jobber_projection"
    | null;
  planYearStart: string;
  planYearEnd: string;
  visitsCompletedThisYear: number;
  visitsScheduledThisYear: number;
  visitsStillToBook: number | null;
  upcomingVisits: HqMembershipUpcomingVisit[];
  schedulingIssue:
    | "jobber_property_not_linked"
    | "no_upcoming_visit"
    | null;
  portalPath: string | null;
  agreementId: string | null;
  founding: boolean;
  lifetimeAddonRevenue: number | null;
  lifetimeAddonSavings: number | null;
  addonServiceCount: number;
  lifetimeMemberSavings: number | null;
}

export interface HqMembershipUpcomingVisit {
  id: string;
  scheduledAt: string;
  serviceLabel: string | null;
  timeWindow: string | null;
  source: "verified_jobber_appointment" | "paired_jobber_projection";
}

interface MembershipAppointmentRow {
  id: string;
  property_id: string;
  jobber_membership_id: string | null;
  external_id: string;
  service_type: string;
  scheduled_at: string;
  status: "scheduled" | "completed" | "cancelled" | "no_show";
  notes: string | null;
}

interface MembershipQueryRow {
  recurring_services?: RecurringMembershipValueRow[] | null;
  id: string;
  homeowner_id: string;
  property_id: string;
  sales_tier: string | null;
  visit_price: number | null;
  annual_rate: number | null;
  visits_per_year: number | null;
  status: string;
  payment_setup_completed_at: string | null;
  stripe_customer_id: string | null;
  stripe_payment_method_id: string | null;
  payment_rail: "stripe_card" | "manual_cash_check";
  manual_payment_approved_at: string | null;
  manual_payment_approved_by: string | null;
  next_billing_date: string | null;
  portal_access_token: string | null;
  agreement_id: string | null;
  founding_member: boolean | null;
  created_at: string;
}

const MEMBERSHIP_BASE_SELECT =
  "id, homeowner_id, property_id, sales_tier, visit_price, annual_rate, visits_per_year, status, payment_setup_completed_at, stripe_customer_id, stripe_payment_method_id, payment_rail, manual_payment_approved_at, manual_payment_approved_by, agreement_id, created_at, recurring_services:membership_recurring_services(status, annual_value_cents)";

const MEMBERSHIP_EXTENDED_SELECT = `${MEMBERSHIP_BASE_SELECT}, next_billing_date, portal_access_token, founding_member`;

interface AddonAggregateRow {
  membership_id: string;
  amount_charged_cents: number;
  saved_cents: number;
}

function isMissingTableError(message: string, table: string): boolean {
  return message.includes("does not exist") && message.includes(table);
}

async function loadAddonAggregatesByMembership(
  membershipIds: string[],
): Promise<Map<string, { revenue: number; savings: number; count: number }>> {
  const totals = new Map<string, { revenue: number; savings: number; count: number }>();
  if (membershipIds.length === 0) {
    return totals;
  }

  const supabase = createServerSupabaseClient();
  const { data, error } = await supabase
    .from("member_addon_transactions")
    .select("membership_id, amount_charged_cents, saved_cents")
    .in("membership_id", membershipIds)
    .in("status", MEMBER_ADDON_REVENUE_STATUSES);

  if (error) {
    if (isMissingTableError(error.message, "member_addon_transactions")) {
      return totals;
    }
    throw new Error(error.message);
  }

  for (const row of (data ?? []) as AddonAggregateRow[]) {
    const membershipId = row.membership_id;
    const current = totals.get(membershipId) ?? {
      revenue: 0,
      savings: 0,
      count: 0,
    };
    current.revenue += Number(row.amount_charged_cents ?? 0) / 100;
    current.savings += Number(row.saved_cents ?? 0) / 100;
    current.count += 1;
    totals.set(membershipId, current);
  }

  return totals;
}

interface LedgerAggregateRow {
  membership_id: string;
  amount_cents: number;
}

async function loadLedgerSavingsByMembership(
  membershipIds: string[],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  if (membershipIds.length === 0) {
    return totals;
  }

  const supabase = createServerSupabaseClient();
  const { data, error } = await supabase
    .from("member_savings_ledger_entries")
    .select("membership_id, amount_cents")
    .in("membership_id", membershipIds);

  if (error) {
    if (isMissingTableError(error.message, "member_savings_ledger_entries")) {
      return totals;
    }
    throw new Error(error.message);
  }

  for (const row of (data ?? []) as LedgerAggregateRow[]) {
    const membershipId = row.membership_id;
    totals.set(
      membershipId,
      (totals.get(membershipId) ?? 0) + Number(row.amount_cents ?? 0) / 100,
    );
  }

  return totals;
}

async function loadMembershipRows(): Promise<MembershipQueryRow[]> {
  const supabase = createServerSupabaseClient();

  const extended = await supabase
    .from("memberships")
    .select(MEMBERSHIP_EXTENDED_SELECT)
    .order("created_at", { ascending: true });

  if (!extended.error) {
    return (extended.data ?? []) as MembershipQueryRow[];
  }

  if (
    isMissingColumnError(extended.error.message, "next_billing_date") ||
    isMissingColumnError(extended.error.message, "portal_access_token") ||
    isMissingColumnError(extended.error.message, "founding_member")
  ) {
    const base = await supabase
      .from("memberships")
      .select(MEMBERSHIP_BASE_SELECT)
      .order("created_at", { ascending: true });

    if (base.error) {
      throw new Error(base.error.message);
    }

    return ((base.data ?? []) as Omit<
      MembershipQueryRow,
      "next_billing_date" | "portal_access_token" | "founding_member"
    >[]).map((row) => ({
      ...row,
      next_billing_date: null,
      portal_access_token: null,
      founding_member: false,
    }));
  }

  throw new Error(extended.error.message);
}

export async function GET(request: Request) {
  const authHeaders = request.headers;
  if (!authorizeAdminRequest(authHeaders)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isCloudPersistenceConnected()) {
    return NextResponse.json({ rows: [], connected: false });
  }

  try {
    const rows = await loadMembershipRows();
    const homeownerIds = [...new Set(rows.map((m) => m.homeowner_id).filter(Boolean))];
    const propertyIds = [...new Set(rows.map((m) => m.property_id).filter(Boolean))];

    const supabase = createServerSupabaseClient();
    const [homeowners, properties, jobberConnection] = await Promise.all([
      homeownerIds.length
        ? supabase.from("homeowners").select("id, full_name").in("id", homeownerIds)
        : Promise.resolve({ data: [] as Array<{ id: string; full_name: string }>, error: null }),
      propertyIds.length
        ? supabase.from("properties").select("id, address, city").in("id", propertyIds)
        : Promise.resolve({ data: [] as Array<{ id: string; address: string; city: string }>, error: null }),
      readJobberConnectionStatus().catch(() => null),
    ]);

    if (homeowners.error) {
      throw new Error(homeowners.error.message);
    }
    if (properties.error) {
      throw new Error(properties.error.message);
    }

    const referenceDate = new Date();
    const { data: appointmentRows, error: appointmentError, count: appointmentCount } =
      propertyIds.length > 0
        ? await supabase
            .from("member_appointments")
            .select("id, property_id, jobber_membership_id, external_id, service_type, scheduled_at, status, notes", { count: "exact" })
            .in("property_id", propertyIds)
            .eq("provider", AUTHORITATIVE_APPOINTMENT_PROVIDER)
            .in("provenance_state", [...AUTHORITATIVE_APPOINTMENT_PROVENANCE_STATES])
            .eq("verification_state", AUTHORITATIVE_APPOINTMENT_VERIFICATION_STATE)
            .eq("match_state", AUTHORITATIVE_APPOINTMENT_MATCH_STATE)
            .order("scheduled_at", { ascending: true })
        : { data: [], count: 0, error: null };

    const appointmentsByProperty = new Map<string, MembershipAppointmentRow[]>();
    for (const row of (appointmentRows ?? []) as MembershipAppointmentRow[]) {
      const propertyAppointments = appointmentsByProperty.get(row.property_id) ?? [];
      propertyAppointments.push(row);
      appointmentsByProperty.set(row.property_id, propertyAppointments);
    }

    const membershipIds = rows.map((row) => row.id);
    const [propertyLinksResult, membershipJobLinksResult, mirrorResult, obligationResult] = await Promise.all([
      propertyIds.length
        ? supabase
          .from("jobber_property_links")
          .select(
            "connection_id, external_property_id, property_id, membership_id", { count: "exact" },
          )
          .eq("connection_id", JOBBER_CONNECTION_ID)
          .in("property_id", propertyIds)
          .eq("link_state", "active")
        : Promise.resolve({ data: [], count: 0, error: null }),
      membershipIds.length
        ? supabase
            .from("jobber_membership_job_links")
            .select(
              "connection_id, external_job_id, external_property_id, membership_id, property_id", { count: "exact" },
            )
            .in("membership_id", membershipIds)
            .eq("link_state", "active")
        : Promise.resolve({ data: [], count: 0, error: null }),
      supabase.from("jobber_visit_projections").select("last_seen_at").eq("connection_id", JOBBER_CONNECTION_ID)
        .order("last_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
      membershipIds.length ? supabase.from("obligations").select("membership_id, target_window_start", { count: "exact" })
        .in("membership_id", membershipIds).not("status", "in", "(completed,waived,void,credited)")
        .gte("target_window_start", formatBusinessCalendarDate(referenceDate)).order("target_window_start", { ascending: true })
        : Promise.resolve({ data: [], count: 0, error: null }),
    ]);
    const propertyLinks = (propertyLinksResult.data ?? []) as HqJobberPropertyLink[];
    const membershipJobLinks = (membershipJobLinksResult.data ??
      []) as HqJobberMembershipJobLink[];
    const externalPropertyIds = [
      ...new Set(propertyLinks.map((link) => link.external_property_id)),
    ];
    const projectionsResult = externalPropertyIds.length
      ? await supabase
          .from("jobber_visit_projections")
          .select(
            "connection_id, external_job_id, external_property_id, external_visit_id, scheduled_start, scheduled_end, title, visit_status, is_complete", { count: "exact" },
          )
          .eq("connection_id", JOBBER_CONNECTION_ID)
          .in("external_property_id", externalPropertyIds)
          .not("scheduled_start", "is", null)
          .order("scheduled_start", { ascending: true })
      : { data: [], count: 0, error: null };
    const complete = (result: { data: unknown[] | null; count: number | null; error: unknown }) =>
      !result.error && result.count === (result.data?.length ?? 0);
    const scheduleObservedAt = mirrorResult.error ? null : mirrorResult.data?.last_seen_at ?? null;
    const scheduleAvailable = memberScheduleAvailable({ observedAt: scheduleObservedAt, now: referenceDate,
      queriesComplete: [propertyLinksResult, membershipJobLinksResult, projectionsResult].every(complete) &&
        !appointmentError && appointmentCount === (appointmentRows?.length ?? 0),
    });
    const windowByMembership = new Map<string, string>();
    if (complete(obligationResult)) for (const obligation of obligationResult.data ?? []) {
      if (!windowByMembership.has(obligation.membership_id)) windowByMembership.set(obligation.membership_id, obligation.target_window_start);
    }
    const jobberProjections = (projectionsResult.data ??
      []) as HqJobberVisitProjection[];

    const nameById = new Map(
      (homeowners.data ?? []).map((h) => [h.id as string, (h.full_name as string) || ""]),
    );
    const addrById = new Map(
      (properties.data ?? []).map((p) => [
        p.id as string,
        [p.address, p.city].filter(Boolean).join(", "),
      ]),
    );

    const addonTotalsByMembership = await loadAddonAggregatesByMembership(
      rows.map((row) => row.id),
    );
    const ledgerSavingsByMembership = await loadLedgerSavingsByMembership(
      rows.map((row) => row.id),
    );

    const out: HqMembershipRow[] = rows.map((m) => {
      // Property identity alone does not prove a visit belongs to this plan.
      // An unscoped appointment can still appear via the read-only property fallback.
      const scopedAppointments = (appointmentsByProperty.get(m.property_id) ?? [])
        .filter(appointment => appointment.jobber_membership_id === m.id);
      const appointmentVisits: MembershipVisitProgressInput[] = scopedAppointments.map((appointment) => ({
        id: appointment.id,
        scheduledAt: appointment.scheduled_at,
        status: appointment.status,
        serviceLabel: appointment.service_type,
        timeWindow: parseTimeWindowFromNotes(appointment.notes),
        source: "verified_jobber_appointment",
      }));
      const appointmentExternalIds = new Set(
        scopedAppointments.map((appointment) => appointment.external_id),
      );
      const activePropertyLink = propertyLinks.find(
        (link) =>
          link.membership_id === m.id && link.property_id === m.property_id,
      );
      const projectionVisits: MembershipVisitProgressInput[] = activePropertyLink
        ? selectLinkedMembershipJobberVisits({
            membershipId: m.id,
            propertyId: m.property_id,
            propertyLinks,
            membershipJobLinks,
            projections: jobberProjections,
          })
            .filter(
              (projection) =>
                !appointmentExternalIds.has(projection.external_visit_id),
            )
            .map((projection) => ({
              id: `jobber-${projection.external_visit_id}`,
              scheduledAt: projection.scheduled_start,
              status: jobberVisitAppointmentStatus(projection),
              serviceLabel: projection.title,
              timeWindow: buildJobberPortalTimeWindow(
                projection.scheduled_start,
                projection.scheduled_end,
              ),
              source: "paired_jobber_projection",
            }))
        : [];
      const progress = buildMembershipAnnualVisitProgress({
        membershipCreatedAt: m.created_at,
        visitsPerYear: m.visits_per_year,
        visits: [...appointmentVisits, ...projectionVisits],
        referenceDate,
      });
      const nextVisit = progress.upcoming[0] ?? null;
      const pairedJobberVisit = nextVisit
        ? null
        : selectPairedJobberNextVisit({
            membershipId: m.id,
            propertyId: m.property_id,
            propertyLinks,
            membershipJobLinks,
            projections: jobberProjections,
            referenceDate,
          });
      const nextScheduledAt =
        nextVisit?.scheduledAt ?? pairedJobberVisit?.scheduled_start ?? null;
      const nextServiceTimeWindow = nextVisit
        ? nextVisit.timeWindow
        : pairedJobberVisit
          ? buildJobberPortalTimeWindow(
              pairedJobberVisit.scheduled_start,
              pairedJobberVisit.scheduled_end,
            )
          : null;
      const nextServiceDate = nextScheduledAt && scheduleAvailable ? formatBusinessCalendarDate(new Date(nextScheduledAt)) : null;
      const nextServiceMonth = nextServiceDate?.slice(0, 7) ?? null;

      const yearly = computeMembershipYearlyValue(m);
      const addonTotals = addonTotalsByMembership.get(m.id);
      const ledgerSavings = ledgerSavingsByMembership.get(m.id);
      const lifetimeMemberSavings =
        ledgerSavings != null && ledgerSavings > 0
          ? ledgerSavings
          : addonTotals && addonTotals.savings > 0
            ? addonTotals.savings
            : 0;
      const lifecycleInput = {
        status: m.status,
        payment_setup_completed_at: m.payment_setup_completed_at,
        stripe_payment_method_id: m.stripe_payment_method_id,
        stripe_customer_id: m.stripe_customer_id,
        payment_rail: m.payment_rail,
        manual_payment_approved_at: m.manual_payment_approved_at,
        manual_payment_approved_by: m.manual_payment_approved_by,
        agreement_id: m.agreement_id,
        sales_tier: m.sales_tier,
        visit_price: m.visit_price,
        visits_per_year: m.visits_per_year,
        nextScheduledAt,
        visitsStillToBook: progress.stillToBook,
      };
      const lifecycle = resolveMembershipLifecycle(lifecycleInput);
      const propertyBooking = !nextScheduledAt && scheduleAvailable ? earliestLinkedPropertyBooking({
        membershipId: m.id, propertyId: m.property_id, links: propertyLinks, projections: jobberProjections, now: referenceDate,
      }) : null;
      const evidence = nextServiceEvidence({
        available: scheduleAvailable, active: lifecycle.isActive, propertyLinked: Boolean(activePropertyLink),
        membershipVisit: nextScheduledAt ? { when: nextScheduledAt, source: nextVisit?.source ?? "paired_jobber_projection" } : null,
        propertyVisit: propertyBooking?.scheduled_start ?? null, windowStart: windowByMembership.get(m.id) ?? null,
        nextBillingDate: m.next_billing_date, now: referenceDate,
      });
      const schedulingIssue =
        scheduleAvailable && lifecycle.isActive && !nextScheduledAt && progress.stillToBook !== 0
          ? activePropertyLink
            ? "no_upcoming_visit"
            : "jobber_property_not_linked"
          : null;

      return {
        id: m.id,
        customerName: nameById.get(m.homeowner_id) || "Unknown",
        address: addrById.get(m.property_id) || "Unknown",
        planLabel:
          m.sales_tier === "biannual"
            ? "Bi-Annual"
            : m.sales_tier === "triannual"
              ? "3× Per Year"
            : m.sales_tier === "quarterly"
              ? "Quarterly"
              : "Unknown",
        tier: (m.sales_tier as HqMembershipRow["tier"]) ?? "unknown",
        status: resolveHqMembershipDisplayStatus(lifecycleInput),
        lifecycleState: lifecycle.state,
        rawStatus: m.status,
        visitPrice: m.visit_price,
        visitsPerYear: m.visits_per_year,
        yearlyValue: yearly,
        cardOnFile: Boolean(m.stripe_payment_method_id),
        paymentRail: m.payment_rail,
        stripeCustomer: Boolean(m.stripe_customer_id),
        nextServiceMonth,
        nextServiceEvidence: evidence,
        nextServiceDate,
        nextServiceTimeWindow: nextServiceTimeWindow ?? (propertyBooking
          ? buildJobberPortalTimeWindow(propertyBooking.scheduled_start, propertyBooking.scheduled_end)
          : null),
        nextServiceSource:
          nextVisit?.source ??
          (pairedJobberVisit ? "paired_jobber_projection" : null),
        planYearStart: progress.planYear.startsAt,
        planYearEnd: progress.planYear.endsAt,
        visitsCompletedThisYear: progress.completed,
        visitsScheduledThisYear: progress.scheduled,
        visitsStillToBook: progress.stillToBook,
        upcomingVisits: progress.upcoming.map((visit) => ({
          id: visit.id,
          scheduledAt: visit.scheduledAt,
          serviceLabel: visit.serviceLabel,
          timeWindow: visit.timeWindow,
          source: visit.source,
        })),
        schedulingIssue,
        portalPath: m.portal_access_token ? `/portal/${m.portal_access_token}` : null,
        agreementId: m.agreement_id,
        founding: Boolean(m.founding_member),
        lifetimeAddonRevenue: addonTotals ? addonTotals.revenue : 0,
        lifetimeAddonSavings: addonTotals ? addonTotals.savings : 0,
        addonServiceCount: addonTotals?.count ?? 0,
        lifetimeMemberSavings,
      };
    });

    const totalAddonRevenue = out.reduce(
      (sum, row) => sum + (row.lifetimeAddonRevenue ?? 0),
      0,
    );

    const jobberConnectionSummary: HqJobberConnectionSummary | null = jobberConnection
      ? {
          status: jobberConnection.status,
          lastVerifiedAt: jobberConnection.lastVerifiedAt,
          lastRefreshedAt: jobberConnection.lastRefreshedAt,
          lastErrorCode: jobberConnection.lastErrorCode,
        }
      : null;

    return NextResponse.json({
      rows: out,
      activePlanSummary: summarizeQualifiedMemberships(rows),
      scheduleObservedAt,
      scheduleAvailable,
      connected: true,
      totalAddonRevenue,
      jobberConnection: jobberConnectionSummary,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load memberships";
    console.error("[memberships] load failed:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
