import type { SqueegeeKingTierId } from "@/lib/membership/tier-config";
import {
  buildSqueegeeKingTierQuote,
  calculateVisitPrice,
  normalizeToSqueegeeKingTier,
} from "@/lib/membership/tier-config";
import type { LeadIntakeFormData, ServiceOption } from "./types";
import { emptyLeadForm } from "./types";

// Only our own service slugs can preselect quote interests. A service click is
// not a membership tier selection or permission to contact a customer by text.
const quoteInterestBySlug = new Map<string, ServiceOption>([
  ["window-cleaning", "Window Cleaning"],
  ["gutter-cleaning", "Gutter Cleaning"],
  ["pressure-washing", "Pressure Washing"],
  ["solar-panel-cleaning", "Solar Panel Cleaning"],
  ["roof-moss-removal", "Roof Moss Removal & Treatment"],
  ["window-screen-repair", "Window Screen Rescreening"],
  ["home-care-memberships", "Full Home Care Membership"],
]);

export interface RequestUrlParams {
  service?: ServiceOption;
  membershipTier: SqueegeeKingTierId | null;
  squareFootage: number | null;
}

export function parseRequestSearchParams(
  searchParams: URLSearchParams,
): RequestUrlParams {
  const membership = searchParams.get("membership");
  const sqftRaw = searchParams.get("sqft");

  let squareFootage: number | null = null;
  if (sqftRaw) {
    const parsed = parseInt(sqftRaw.replace(/\D/g, ""), 10);
    if (parsed > 0) squareFootage = parsed;
  }

  return {
    service: quoteInterestBySlug.get(searchParams.get("service") ?? ""),
    membershipTier: membership
      ? normalizeToSqueegeeKingTier(membership)
      : null,
    squareFootage,
  };
}

export function buildLeadFormFromParams(
  params: RequestUrlParams,
): LeadIntakeFormData {
  const form: LeadIntakeFormData = {
    ...emptyLeadForm,
    servicesInterested: params.service ? [params.service] : [],
    squareFootage: params.squareFootage,
    membershipTier: params.membershipTier,
  };

  if (!params.membershipTier) return form;

  const tier = params.membershipTier;
  const label = buildSqueegeeKingTierQuote(tier, params.squareFootage ?? 2500)
    .label;
  const noteLine = `Interested in ${label} membership.`;

  return {
    ...form,
    servicesInterested: Array.from(new Set<ServiceOption>([...form.servicesInterested, "Full Home Care Membership"])),
    notes: noteLine,
  };
}

export function estimatedPriceForLead(
  tier: SqueegeeKingTierId | null,
  squareFootage: number | null,
): number | null {
  if (!tier) return null;

  // Public estimates intentionally quote exterior glass only. Screens,
  // interior cleaning, cobweb removal, and specialty work are selected and
  // priced later in the personalized care plan.
  return calculateVisitPrice(tier, squareFootage ?? 2500, {
    includeScreens: false,
    includeInterior: false,
  });
}
