import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE_NAME, getAdminAccessMode, verifyAdminSessionToken } from "@/lib/admin/server-auth";
import { HomepageEditor } from "./website-editor";

export const metadata = { title: "Edit website | SqueegeeKing HQ" };

export default async function WebsiteEditorPage() {
  const jar = await cookies();
  if (getAdminAccessMode() !== "pin" || !verifyAdminSessionToken(jar.get(ADMIN_SESSION_COOKIE_NAME)?.value)) {
    redirect("/hq?returnTo=%2Fhq%2Fwebsite");
  }
  return <HomepageEditor />;
}
