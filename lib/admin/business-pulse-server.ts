import "server-only";
import { summarizeReviewedHousecallWork } from "./reviewed-housecall-work";
import { summarizeRecordedJobberHistory, type HistoricalJobberWorkRow } from "./recorded-jobber-work";

import {
  createServerSupabaseClient,
  isSupabaseConfigured,
  isServiceRoleConfigured,
} from "@/lib/persistence/supabase/client";
import {
  buildBusinessPulseSnapshot,
  COMPLETE_PULSE_COVERAGE,
  resolveBusinessPulseRange,
  type BusinessPulseAddonRow,
  type BusinessPulseAgreementRow,
  type BusinessPulseBillingChargeRow,
  type BusinessPulseJobRow,
  type BusinessPulseLeadRow,
  type BusinessPulseMembershipRow,
  type BusinessPulseMonthlyJobRow,
  type BusinessPulsePeriod,
  type BusinessPulsePropertyLinkRow,
  type BusinessPulseSnapshot,
} from "./business-pulse";

const JOB_LIMIT = 5_000;
const HISTORICAL_JOB_LIMIT = 10_000;
const ROW_LIMIT = 2_000;
const PAGE_SIZE = 500;

async function readPages(
  limit: number,
  query: (from: number, to: number) => PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>,
) {
  const data: unknown[] = [];
  for (let from = 0; from <= limit; from += PAGE_SIZE) {
    const size = Math.min(PAGE_SIZE, limit + 1 - from);
    const page = await query(from, from + size - 1);
    if (page.error) return { data: [], error: page.error, capped: false };
    data.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < size) break;
  }
  return { data: data.slice(0, limit), error: null, capped: data.length > limit };
}

function unavailableSnapshot(
  preset: BusinessPulsePeriod,
  warning: string,
): BusinessPulseSnapshot {
  const range = resolveBusinessPulseRange(preset);
  const currentYear = Number(
    resolveBusinessPulseRange("year").startCalendarDate.slice(0, 4),
  );
  const emptySource = {
    label: "Unavailable",
    status: "attention" as const,
    lastEventAt: null,
    detail: warning,
  };
  return {
    generatedAt: new Date().toISOString(),
    source: "unavailable",
    coverage: { jobberWork: false, jobberPaid: false, jobberHistory: false, propertyLinks: false, membershipArr: false, collections: false, leads: false },
    range,
    metrics: {
      paidWorkValueCents: 0,
      completedWorkValueCents: 0,
      bookedWorkValueCents: 0,
      membershipPaidWorkValueCents: 0,
      unclassifiedPaidWorkValueCents: 0,
      homeAtlasMembershipCollectedCents: 0,
      activeArrCents: 0,
      arrAddedCents: 0,
      activeMembers: 0,
      membershipsSold: 0,
      leads: 0,
      jobsBooked: 0,
      jobsCompleted: 0,
      jobsMarkedPaid: 0,
      classifiedJobs: 0,
      unclassifiedJobs: 0,
    },
    monthlyRevenue: {
      currentYear,
      years: [currentYear],
      points: [],
      earliestRecordedMonth: null,
      earliestArrMonth: null,
    },
    leadMix: [],
    recentJobs: [],
    recentMembershipSales: [],
    sources: {
      homeAtlas: { ...emptySource, label: "HomeAtlas" },
      jobber: { ...emptySource, label: "Jobber" },
      stripe: { ...emptySource, label: "Stripe" },
      goHighLevel: {
        label: "GoHighLevel",
        status: "not_connected",
        lastEventAt: null,
        detail: "Optional attribution layer.",
      },
    },
    warnings: [warning],
    definitions: [],
  };
}

export async function loadBusinessPulseSnapshot(
  preset: BusinessPulsePeriod,
): Promise<BusinessPulseSnapshot> {
  if (!isSupabaseConfigured() || !isServiceRoleConfigured()) {
    return unavailableSnapshot(preset, "Supabase is not configured in this environment.");
  }

  const now = new Date();
  const range = resolveBusinessPulseRange(preset, now);
  const supabase = createServerSupabaseClient();
  const [
    jobsResult,
    historicalJobsResult,
    membershipsResult,
    agreementsResult,
    propertyLinksResult,
    billingChargesResult,
    addonsResult,
    leadsResult,
    connectionResult,
    latestJobberResult,
    stripeEventsResult,
  ] = await Promise.all([
    readPages(JOB_LIMIT, (from, to) => supabase
      .from("jobber_visit_projections")
      .select(
        "external_job_id, external_property_id, job_number, title, client_name, scheduled_start, is_complete, job_total_cents, visit_invoice_status, source_observed_at, updated_at",
      )
      .eq("connection_id", "squeegeeking")
      .neq("visit_status", "REMOVED")
      .gte("scheduled_start", range.startUtc)
      .lt("scheduled_start", range.endUtc)
      .order("scheduled_start", { ascending: false })
      .order("id")
      .range(from, to)),
    readPages(HISTORICAL_JOB_LIMIT, (from, to) => supabase
      .from("jobber_visit_projections")
      .select(
        "external_job_id, scheduled_start, job_total_cents, visit_invoice_status, is_complete, job_type",
      )
      .eq("connection_id", "squeegeeking")
      .neq("visit_status", "REMOVED")
      .not("scheduled_start", "is", null)
      .order("scheduled_start", { ascending: true })
      .order("id")
      .range(from, to)),
    readPages(ROW_LIMIT, (from, to) => supabase
      .from("memberships")
      .select(
        "id, property_id, agreement_id, status, annual_rate, visit_price, visits_per_year, payment_setup_completed_at, stripe_payment_method_id, stripe_customer_id, payment_rail, manual_payment_approved_at, manual_payment_approved_by, recurring_services:membership_recurring_services(status, annual_value_cents)",
      )
      .order("id")
      .range(from, to)),
    readPages(ROW_LIMIT, (from, to) => supabase
      .from("signed_agreements")
      .select("id, membership_id, homeowner_name, signed_at")
      .order("signed_at", { ascending: false })
      .order("id")
      .range(from, to)),
    readPages(ROW_LIMIT, (from, to) => supabase
      .from("jobber_property_links")
      .select("external_property_id, membership_id, property_id, link_state")
      .eq("connection_id", "squeegeeking")
      .eq("link_state", "active")
      .order("id")
      .range(from, to)),
    readPages(ROW_LIMIT, (from, to) => supabase
      .from("membership_billing_charges")
      .select("status, amount, amount_collected, charged_at")
      .in("status", ["paid", "charged"])
      .gte("charged_at", range.startUtc)
      .lt("charged_at", range.endUtc)
      .order("id")
      .range(from, to)),
    readPages(ROW_LIMIT, (from, to) => supabase
      .from("member_addon_transactions")
      .select("status, amount_charged_cents, service_date, payment_status, customer_approved_at")
      .eq("payment_status", "paid")
      .gte("customer_approved_at", range.startUtc)
      .lt("customer_approved_at", range.endUtc)
      .order("id")
      .range(from, to)),
    readPages(ROW_LIMIT, (from, to) => supabase
      .from("lead_intakes")
      .select("source, submitted_at")
      .gte("submitted_at", range.startUtc)
      .lt("submitted_at", range.endUtc)
      .order("id")
      .range(from, to)),
    supabase
      .from("jobber_connections")
      .select("status")
      .eq("id", "squeegeeking")
      .maybeSingle(),
    supabase
      .from("jobber_visit_projections")
      .select("last_seen_at")
      .eq("connection_id", "squeegeeking")
      .order("last_seen_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("stripe_event_ledger")
      .select("received_at, processing_error")
      .order("received_at", { ascending: false })
      .limit(100),
  ]);

  const pagedSources = [
    ["Jobber jobs", jobsResult],
    ["Jobber historical revenue", historicalJobsResult],
    ["Memberships", membershipsResult],
    ["Signed agreements", agreementsResult],
    ["Jobber property links", propertyLinksResult],
    ["Membership charges", billingChargesResult],
    ["Member add-ons", addonsResult],
    ["Lead intakes", leadsResult],
  ] as const;
  const warnings = pagedSources.flatMap(([label, result]) =>
    result.error ? [`${label} could not load. Try refreshing.`]
      : result.capped ? [`${label} exceeded the reporting limit; affected totals are unavailable.`]
      : [],
  );
  if (connectionResult.error || latestJobberResult.error) warnings.push("Jobber sync status could not load.");
  if (stripeEventsResult.error) warnings.push("Stripe event ledger could not load.");
  const complete = (result: { error: unknown; capped: boolean }) => !result.error && !result.capped;
  const hiddenInvoices = (rows: unknown[]) => (rows as BusinessPulseMonthlyJobRow[])
    .some((row) => row.visit_invoice_status?.toUpperCase() === "PERMISSION_HIDDEN");
  if (hiddenInvoices(jobsResult.data) || hiddenInvoices(historicalJobsResult.data)) {
    warnings.push("Jobber invoice permissions hide payment status on some visits. Affected paid totals are unavailable.");
  }
  const coverage = {
    ...COMPLETE_PULSE_COVERAGE,
    jobberWork: complete(jobsResult),
    jobberPaid: complete(jobsResult) && !hiddenInvoices(jobsResult.data),
    jobberHistory: complete(historicalJobsResult) && !hiddenInvoices(historicalJobsResult.data),
    propertyLinks: complete(propertyLinksResult) && complete(membershipsResult),
    membershipArr: complete(membershipsResult) && complete(agreementsResult),
    collections: complete(billingChargesResult) && complete(addonsResult),
    leads: complete(leadsResult),
  };
  const connection = connectionResult.data as { status: string } | null;
  const latestJobber = latestJobberResult.data as { last_seen_at: string | null } | null;
  const stripeEvents = (stripeEventsResult.data ?? []) as Array<{
    received_at: string;
    processing_error: string | null;
  }>;

  const snapshot = buildBusinessPulseSnapshot({
    range,
    now,
    coverage,
    stripeReadFailed: Boolean(stripeEventsResult.error),
    jobs: (jobsResult.data ?? []) as BusinessPulseJobRow[],
    historicalJobs: (historicalJobsResult.data ?? []) as BusinessPulseMonthlyJobRow[],
    memberships: (membershipsResult.data ?? []) as BusinessPulseMembershipRow[],
    agreements: (agreementsResult.data ?? []) as BusinessPulseAgreementRow[],
    propertyLinks: (propertyLinksResult.data ?? []) as BusinessPulsePropertyLinkRow[],
    billingCharges: (billingChargesResult.data ?? []) as BusinessPulseBillingChargeRow[],
    addons: (addonsResult.data ?? []) as BusinessPulseAddonRow[],
    leads: (leadsResult.data ?? []) as BusinessPulseLeadRow[],
    jobberConnectionStatus: connection?.status ?? null,
    jobberLastSyncedAt: latestJobber?.last_seen_at ?? null,
    stripeConfigured: Boolean(
      process.env.STRIPE_SECRET_KEY?.trim() &&
        process.env.STRIPE_WEBHOOK_SECRET?.trim(),
    ),
    stripeLastEventAt: stripeEvents[0]?.received_at ?? null,
    stripeProcessingErrors: stripeEvents.filter((event) => event.processing_error)
      .length,
    goHighLevelConfigured: Boolean(
      process.env.GOHIGHLEVEL_PRIVATE_INTEGRATION_TOKEN?.trim() &&
        process.env.GOHIGHLEVEL_LOCATION_ID?.trim(),
    ),
    warnings,
  });
  const historicalRows = complete(historicalJobsResult)
    ? historicalJobsResult.data as HistoricalJobberWorkRow[]
    : null;
  const history = historicalRows ? summarizeRecordedJobberHistory(historicalRows, now) : null;
  return {
    ...snapshot,
    recordedJobberWork: history?.lifetime ?? null,
    recordedPlanEras: history?.planEras ?? null,
    comparableJobberGrowth: history?.comparison ?? null,
    reviewedHousecallWork: historicalRows ? summarizeReviewedHousecallWork(process.env.HQ_REVIEWED_HOUSECALL_HISTORY, historicalRows) : null,
  };
}
