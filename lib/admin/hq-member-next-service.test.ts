import { describe, expect, it } from "vitest";
import { earliestLinkedPropertyBooking, memberNextServiceLabel, memberScheduleAvailable, nextServiceEvidence } from "./hq-member-next-service";

const now = new Date("2026-11-30T08:00Z");
const link = { connection_id: "company", external_property_id: "jobber-property", property_id: "home", membership_id: "plan" };
const upcoming = {
  connection_id: "company", external_property_id: "jobber-property", external_visit_id: "visit",
  external_job_id: "job", scheduled_start: "2026-12-01T03:00:00Z", scheduled_end: null, title: "Window cleaning", visit_status: "UPCOMING", is_complete: false,
};
const base = { available: true, active: true, propertyLinked: true, membershipVisit: null, propertyVisit: null, windowStart: null, nextBillingDate: null, now };

describe("Members next service evidence", () => {
  it("selects only a future booked visit at an exact, unambiguous property link", () => {
    expect(earliestLinkedPropertyBooking({
      membershipId: "plan", propertyId: "home", links: [link], now,
      projections: [
        { ...upcoming, connection_id: "other", scheduled_start: "2026-11-30T09:00Z" },
        { ...upcoming, visit_status: "CANCELLED", scheduled_start: "2026-11-30T09:00Z" },
        { ...upcoming, visit_status: "UNSCHEDULED", scheduled_start: "2026-11-30T09:00Z" },
        { ...upcoming, scheduled_start: "2026-11-30T07:00Z" },
        upcoming,
      ],
    })).toEqual(upcoming);
    expect(earliestLinkedPropertyBooking({membershipId:"plan",propertyId:"home",links:[link,{...link,external_property_id:"other"}],projections:[upcoming],now})).toBeNull();
    expect(memberNextServiceLabel(nextServiceEvidence({ ...base, propertyVisit: upcoming.scheduled_start }), null))
      .toBe("Nov 30, 2026");
    expect(memberNextServiceLabel({kind:"property_booking",date:"2026-11-30"}, "7:00 PM")).toBe("Nov 30, 2026 · 7:00 PM");
  });

  it("shows a verified membership booking over the property visit and dates it in Pacific time", () => {
    expect(nextServiceEvidence({...base,propertyVisit:upcoming.scheduled_start,membershipVisit:{when:"2026-12-05T06:00Z",source:"verified_jobber_appointment"}}))
      .toEqual({kind:"membership_booking",date:"2026-12-04",source:"verified_jobber_appointment"});
  });

  it("labels target/billing dates without implying a scheduled service", () => {
    expect(memberNextServiceLabel(nextServiceEvidence({...base,windowStart:"2026-12-12",nextBillingDate:"2026-12-01"}),null)).toBe("December 2026 · Target service window, not booked");
    expect(memberNextServiceLabel(nextServiceEvidence({...base,nextBillingDate:"2026-12-01"}),null)).toBe("December 2026 · Billing timing, not a booking");
    expect(nextServiceEvidence({...base,windowStart:"2026-11-29"})).toEqual({kind:"no_linked_visit"});
    expect(nextServiceEvidence({...base,propertyLinked:false})).toEqual({kind:"property_unpaired"});
  });

  it("treats stale, incomplete, future, or absent observations as unknown", () => {
    expect(memberScheduleAvailable({observedAt:"2026-11-30T07:16Z",now,queriesComplete:true})).toBe(true);
    for (const observedAt of ["2026-11-30T07:14Z","2026-11-30T08:01Z",null]) expect(memberScheduleAvailable({observedAt,now,queriesComplete:true})).toBe(false);
    expect(memberScheduleAvailable({observedAt:"2026-11-30T07:16Z",now,queriesComplete:false})).toBe(false);
    expect(nextServiceEvidence({...base,available:false,propertyVisit:upcoming.scheduled_start})).toEqual({kind:"unavailable"});
  });
});
