import { describe, expect, it } from "vitest";
import {
  buildCareOpportunities,
  buildExceptionCodes,
  buildJourneyActions,
  buildJourneyStages,
  journeyCompletionPercent,
  scoreCustomerMatch,
} from "./atlas-pulse-model";

describe("Atlas Pulse journey", () => {
  it("shows a complete eight-step activation", () => {
    const stages = buildJourneyStages({
      hasLead: true,
      hasPresentation: true,
      hasAgreement: true,
      paymentReady: true,
      portalUrl: "https://www.squeegeeking.net/portal/token",
      welcomeDeliveryStatus: "delivered",
      manualEmailComplete: true,
      manualPortalComplete: true,
      jobberLinked: true,
      visitScheduled: true,
    });

    expect(journeyCompletionPercent(stages)).toBe(100);
    expect(buildExceptionCodes(stages)).toEqual([]);
  });

  it("marks approved cash/check ready without treating a billing window as a booked visit", () => {
    const stages = buildJourneyStages({
      hasLead: true, hasPresentation: true, hasAgreement: true,
      paymentReady: true, paymentRail: "manual_cash_check",
      portalUrl: "/portal/example", welcomeDeliveryStatus: "delivered",
      manualPortalComplete: true, jobberLinked: true, visitScheduled: false,
    });
    expect(stages.find((stage) => stage.id === "payment")).toMatchObject({
      status: "complete", detail: "Cash/check approved",
    });
    expect(stages.find((stage) => stage.id === "scheduled")).toMatchObject({
      status: "attention", detail: "Next visit is not scheduled",
    });
  });

  it("distinguishes property-level visit evidence from a confirmed membership visit", () => {
    const stages = buildJourneyStages({
      hasLead: true, hasPresentation: true, hasAgreement: true,
      paymentReady: true, portalUrl: null, welcomeDeliveryStatus: null,
      jobberLinked: true, visitScheduled: true, linkedPropertyVisitOnly: true,
    });
    expect(stages.find((stage) => stage.id === "scheduled")).toMatchObject({
      status: "waiting", detail: "Upcoming Jobber visit at this property; plan scope unverified",
    });
    expect(buildExceptionCodes(stages)).not.toContain("scheduled");
  });

  it("does not report missing payments, appointments, or links from unavailable evidence", () => {
    const stages = buildJourneyStages({
      hasLead: true, hasPresentation: true, hasAgreement: true, paymentReady: true,
      portalUrl: "/portal/example", welcomeDeliveryStatus: null,
      jobberLinked: false, jobberLinkKnown: false, scheduleKnown: false,
      welcomeHistoryKnown: false, founderConfirmationKnown: false, visitScheduled: false,
    });
    expect(buildExceptionCodes(stages)).toEqual([]);
    expect(journeyCompletionPercent(stages)).toBeLessThan(100);

    const actions = buildJourneyActions({
      membershipId: "membership", presentationId: "presentation", homeownerId: "homeowner",
      portalUrl: "/portal/example", paymentReady: true, hasAgreement: true,
      jobberLinked: false, jobberLinkKnown: false, scheduleKnown: false,
      welcomeHistoryKnown: false, founderConfirmationKnown: false,
      jobberWebUri: null, visitScheduled: false,
    });
    expect(actions.map((action) => action.id)).toEqual(["copy-portal", "open-passport"]);
  });

  it("keeps an accepted email visible until delivery is confirmed", () => {
    const stages = buildJourneyStages({
      hasLead: true,
      hasPresentation: true,
      hasAgreement: true,
      paymentReady: true,
      portalUrl: "https://www.squeegeeking.net/portal/token",
      welcomeDeliveryStatus: "accepted",
      jobberLinked: false,
      visitScheduled: false,
    });

    expect(stages.find((stage) => stage.id === "portal")?.status).toBe(
      "attention",
    );
    expect(buildExceptionCodes(stages)).toEqual(["email", "portal", "jobber"]);
  });

  it("keeps provider evidence separate from a founder-confirmed handoff", () => {
    const stages = buildJourneyStages({
      hasLead: true,
      hasPresentation: true,
      hasAgreement: true,
      paymentReady: true,
      portalUrl: "https://www.squeegeeking.net/portal/token",
      welcomeDeliveryStatus: "accepted",
      manualEmailComplete: true,
      manualPortalComplete: true,
      jobberLinked: false,
      visitScheduled: false,
    });

    expect(stages.find((stage) => stage.id === "email")).toMatchObject({
      status: "complete",
      detail: "Founder confirmed the email handoff",
    });
    expect(stages.find((stage) => stage.id === "portal")).toMatchObject({
      status: "complete",
      detail: "Founder confirmed customer portal access",
    });
    expect(buildExceptionCodes(stages)).toEqual(["jobber"]);
  });

  it("marks only the next sequential step as actionable for a new lead", () => {
    const stages = buildJourneyStages({
      hasLead: true,
      hasPresentation: false,
      hasAgreement: false,
      paymentReady: false,
      portalUrl: null,
      welcomeDeliveryStatus: null,
      jobberLinked: false,
      visitScheduled: false,
    });

    expect(buildExceptionCodes(stages)).toEqual(["presentation"]);
    expect(stages.find((stage) => stage.id === "agreement")?.status).toBe(
      "waiting",
    );
  });
});

describe("Atlas Pulse founder actions", () => {
  it("offers one reversible email and portal confirmation", () => {
    const base = {
      membershipId: "9aa145b0-ea61-4fd0-a82a-f235de827e64",
      presentationId: null,
      homeownerId: "56f02273-fb07-4d50-b948-d44242fbecad",
      portalUrl: "/portal/token",
      paymentReady: true,
      hasAgreement: true,
      jobberLinked: true,
      jobberWebUri: null,
      visitScheduled: true,
    };

    expect(
      buildJourneyActions({
        ...base,
        manualEmailComplete: false,
        manualPortalComplete: false,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "set_manual_completion",
          completed: true,
          label: "Mark email + portal complete",
        }),
      ]),
    );
    expect(
      buildJourneyActions({
        ...base,
        manualEmailComplete: true,
        manualPortalComplete: true,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "set_manual_completion",
          completed: false,
          label: "Undo founder confirmation",
        }),
      ]),
    );
  });
});

describe("Atlas Pulse matchmaker", () => {
  it("marks matching email and phone as high confidence", () => {
    const result = scoreCustomerMatch(
      {
        name: "Sylvia Moss",
        email: "SYLVIA@example.com",
        phone: "(559) 555-0112",
      },
      {
        name: "Sylvia Moss",
        email: "sylvia@example.com",
        phone: "559-555-0112",
      },
    );

    expect(result?.confidence).toBe("high");
    expect(result?.reasons).toEqual(
      expect.arrayContaining(["same email", "same phone", "same name"]),
    );
  });

  it("does not suggest a weak name-only resemblance", () => {
    expect(
      scoreCustomerMatch(
        { name: "John Smith", email: "john@one.example" },
        { name: "John Stone", email: "john@two.example" },
      ),
    ).toBeNull();
  });
});

describe("Atlas Pulse care forecast", () => {
  it("uses the fixed interior and screen add-on standards", () => {
    const opportunities = buildCareOpportunities({ month: 4 });
    expect(opportunities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "interior_cleaning", amount: 100 }),
        expect.objectContaining({ id: "screen_cleaning", amount: 50 }),
      ]),
    );
  });

  it("does not repeat a recently completed service", () => {
    const opportunities = buildCareOpportunities({
      month: 10,
      recentServiceNames: ["Interior window cleaning", "Gutter cleaning"],
    });
    expect(opportunities.some((item) => item.id === "interior_cleaning")).toBe(
      false,
    );
    expect(opportunities.some((item) => item.id === "gutter_care")).toBe(false);
  });
});
