import type { Metadata } from "next";
import { buildPublicPageMetadata } from "@/lib/marketing/page-metadata";
import { RequestForm } from "@/components/acquisition/request-form";

export const metadata: Metadata = buildPublicPageMetadata({
  title: "Request a Free Cleaning Quote in Chico, CA",
  description:
    "Free Chico quotes for window cleaning, gutters, pressure washing, solar panel cleaning, roof moss removal, screen repair and recurring home care.",
  path: "/request",
});

export default function RequestPage() {
  return <RequestForm />;
}
