import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE_NAME, getAdminAccessMode, verifyAdminSessionToken } from "@/lib/admin/server-auth";
import { MarketingStudio } from "./marketing-studio";

export const metadata = { title: "Marketing Studio | SqueegeeKing HQ" };

export default async function MarketingPage() {
  const jar = await cookies();
  if (getAdminAccessMode() !== "pin" || !verifyAdminSessionToken(jar.get(ADMIN_SESSION_COOKIE_NAME)?.value)) {
    redirect("/hq?returnTo=%2Fhq%2Fmarketing");
  }
  return <MarketingStudio />;
}
