import type { Metadata } from "next";
import { GrowthCommandCenterPage } from "@/components/admin/growth-command-center-page";

export const metadata: Metadata = {
  title: "Membership Calculator | HomeAtlas HQ",
  description:
    "Private calculator for the annual value of new memberships.",
  robots: { index: false, follow: false },
};

export default function HqGrowthPlanningPage() {
  return <GrowthCommandCenterPage />;
}
