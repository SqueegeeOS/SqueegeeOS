import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { HqLandingGate } from "@/components/admin/hq-landing-gate";
import { authorizeAdminRequest } from "@/lib/admin/server-auth";
import { safeHqReturnPath } from "@/lib/admin/hq-return-path";

export const metadata: Metadata = {
  title: "HomeAtlas HQ | SqueegeeKing",
  description: "Private owner workspace for SqueegeeKing.",
  robots: { index:false, follow:false },
};

export default async function HqPage({searchParams}: {searchParams:Promise<{returnTo?:string|string[]}>}) {
  const [query, requestHeaders] = await Promise.all([searchParams,headers()]);
  const nextPath=safeHqReturnPath(query.returnTo);
  if(authorizeAdminRequest(requestHeaders)) redirect(nextPath);
  return <HqLandingGate nextPath={nextPath}/>;
}
