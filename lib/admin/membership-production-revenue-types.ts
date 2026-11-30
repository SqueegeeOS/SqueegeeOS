export interface MembershipProductionSigning {
  membershipId: string;
  propertyId: string;
  customerName: string;
  propertyAddress: string;
  tier: "biannual" | "triannual" | "quarterly" | "unknown";
  visitPrice: number | null;
  yearlyValue: number | null;
  signedAt: string;
  cardOnFile: boolean;
}

export interface MembershipProductionRevenueOverview {
  /** Memberships with a signed agreement whose signed_at falls on today (Pacific Time). */
  membersSignedToday: number;
  /** Same, current Pacific calendar month to date. */
  membersSignedThisMonth: number;
  /** Non-cancelled members with card on file (Stripe PM or payment setup completed). */
  cardOnFileCount: number;
  /** Non-cancelled members on book with a signed agreement. */
  membersOnBook: number;
  /** Sum of yearly value for on-book members that pass strict isMembershipActive. */
  activeMembershipValue: number;
  /** Sum of yearly value for all on-book members (signed agreement, not cancelled). */
  expectedYearlyMembershipRevenue: number;
  /** Confirmed paid checkout add-ons only. Null when the source is unavailable. */
  addonRevenueCollected: number | null;
  recentSignings: MembershipProductionSigning[];
  source: "supabase" | "unavailable";
}
