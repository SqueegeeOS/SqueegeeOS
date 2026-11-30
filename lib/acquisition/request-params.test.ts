import { PUBLIC_SERVICES } from "@/lib/marketing/public-services";
import { serviceOptions } from "./types";
import { describe, expect, it } from "vitest";
import {
  buildLeadFormFromParams,
  estimatedPriceForLead,
  parseRequestSearchParams,
} from "./request-params";

describe("parseRequestSearchParams", () => {
  it.each(PUBLIC_SERVICES)("keeps the $slug service selected on the quote form without opting into a tier or texts", (service) => {
    const form = buildLeadFormFromParams(parseRequestSearchParams(new URLSearchParams({ service: service.slug })));
    expect(form.servicesInterested).toEqual([service.slug === "home-care-memberships" ? "Full Home Care Membership" : service.name]);
    expect(serviceOptions).toContain(form.servicesInterested[0]);
    expect(form.membershipTier).toBeNull();
    expect(form.smsConsent).toBe(false);
  });

  it("ignores unrecognized service values rather than submitting arbitrary text", () => {
    const form = buildLeadFormFromParams(parseRequestSearchParams(new URLSearchParams("service=constructor")));
    expect(form.servicesInterested).toEqual([]);
  });

  it("retains the service independently of an explicit membership selection", () => {
    const form = buildLeadFormFromParams(parseRequestSearchParams(new URLSearchParams("service=gutter-cleaning&membership=quarterly")));
    expect(form.servicesInterested).toEqual(["Gutter Cleaning", "Full Home Care Membership"]);
  });

  it("reads membership and sqft from query string", () => {
    const params = parseRequestSearchParams(
      new URLSearchParams("membership=quarterly&sqft=3200"),
    );

    expect(params.membershipTier).toBe("quarterly");
    expect(params.squareFootage).toBe(3200);
  });

  it("normalizes bi-annual aliases", () => {
    const params = parseRequestSearchParams(
      new URLSearchParams("membership=bi-annual"),
    );

    expect(params.membershipTier).toBe("biannual");
    expect(params.squareFootage).toBeNull();
  });
});

describe("buildLeadFormFromParams", () => {
  it("pre-selects membership service and tier note", () => {
    const form = buildLeadFormFromParams({
      membershipTier: "quarterly",
      squareFootage: 2500,
    });

    expect(form.membershipTier).toBe("quarterly");
    expect(form.servicesInterested).toContain("Full Home Care Membership");
    expect(form.notes).toContain("Quarterly");
  });
});

describe("estimatedPriceForLead", () => {
  it("returns the exterior-only visit price for tier and sqft", () => {
    expect(estimatedPriceForLead("quarterly", 2500)).toBe(250);
    expect(estimatedPriceForLead("biannual", 2500)).toBe(312);
  });

  it("returns null without a tier", () => {
    expect(estimatedPriceForLead(null, 2500)).toBeNull();
  });
});
