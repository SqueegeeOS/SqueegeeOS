import { JOBBER_MIRROR_STALE_AFTER_MS } from "@/lib/admin/business-pulse";
import { formatBusinessCalendarDate } from "@/lib/admin/company-business-timezone";
import type { HqJobberPropertyLink, HqJobberVisitProjection } from "@/lib/care-operations/jobber-hq-schedule";

export function memberScheduleAvailable(input: {
  observedAt: string | null;
  now: Date;
  queriesComplete: boolean;
}): boolean {
  const age = input.now.getTime() - Date.parse(input.observedAt ?? "");
  return input.queriesComplete && Number.isFinite(age) && age >= 0 && age <= JOBBER_MIRROR_STALE_AFTER_MS;
}

/** Evidence of a booking only. Does not classify a job as membership work. */
export function earliestLinkedPropertyBooking(input: {
  membershipId: string;
  propertyId: string;
  links: HqJobberPropertyLink[];
  projections: HqJobberVisitProjection[];
  now: Date;
}): HqJobberVisitProjection | null {
  const matches = input.links.filter(link => link.membership_id === input.membershipId && link.property_id === input.propertyId);
  if (matches.length !== 1) return null;
  const [link] = matches;
  return input.projections.filter(visit => visit.connection_id === link.connection_id &&
    visit.external_property_id === link.external_property_id && visit.is_complete === false &&
    visit.visit_status.trim().toUpperCase() === "UPCOMING" && Date.parse(visit.scheduled_start) >= input.now.getTime())
    .sort((a,b)=>Date.parse(a.scheduled_start)-Date.parse(b.scheduled_start))[0] ?? null;
}

type Source = "verified_jobber_appointment" | "paired_jobber_projection";
export type NextServiceEvidence =
  | { kind: "membership_booking"; date: string; source: Source }
  | { kind: "property_booking"; date: string }
  | { kind: "planning"; date: string; basis: "service_window" | "billing" }
  | { kind: "no_linked_visit" | "property_unpaired" | "unavailable" | "not_active" };

export function nextServiceEvidence(input: {
  available: boolean;
  active: boolean;
  propertyLinked: boolean;
  membershipVisit: { when: string; source: Source } | null;
  propertyVisit: string | null;
  windowStart: string | null;
  nextBillingDate: string | null;
  now: Date;
}): NextServiceEvidence {
  if (!input.active) return { kind: "not_active" };
  if (!input.available) return { kind: "unavailable" };
  const dateFor = (value: string) => formatBusinessCalendarDate(new Date(value));
  if (input.membershipVisit) return { kind: "membership_booking", date: dateFor(input.membershipVisit.when), source: input.membershipVisit.source };
  if (input.propertyVisit) return { kind: "property_booking", date: dateFor(input.propertyVisit) };
  const today = formatBusinessCalendarDate(input.now);
  if (input.windowStart && input.windowStart >= today) return { kind: "planning", date: input.windowStart, basis: "service_window" };
  if (input.nextBillingDate && input.nextBillingDate >= today) return { kind: "planning", date: input.nextBillingDate, basis: "billing" };
  return { kind: input.propertyLinked ? "no_linked_visit" : "property_unpaired" };
}

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export function memberNextServiceLabel(evidence: NextServiceEvidence, timeWindow: string | null): string {
  switch (evidence.kind) {
    case "membership_booking": return [dateFormat.format(new Date(evidence.date+"T12:00:00Z")), timeWindow, "Membership visit"].filter(Boolean).join(" · ");
    case "property_booking": return dateFormat.format(new Date(evidence.date+"T12:00:00Z")) + " · Jobber property visit (plan scope unverified)";
    case "planning": return monthFormat.format(new Date(evidence.date+"T12:00:00Z")) + (evidence.basis === "billing" ? " · Billing timing, not a booking" : " · Target service window, not booked");
    case "property_unpaired": return "Jobber property not linked";
    case "no_linked_visit": return "No future visit linked";
    case "unavailable": return "Schedule unavailable";
    case "not_active": return "—";
  }
}
