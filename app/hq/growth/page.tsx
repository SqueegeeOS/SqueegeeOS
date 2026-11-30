import type { Metadata } from "next";
import { WeeklyFieldBriefPage } from "@/components/admin/weekly-field-brief-page";

export const metadata: Metadata = {
  title: "Growth & Weekly Field Operations | HomeAtlas HQ",
  description: "Private HomeAtlas field operations and weekly technician briefs.",
  robots: { index: false, follow: false },
};

export default function HqGrowthPage() {
  return <WeeklyFieldBriefPage />;
}
