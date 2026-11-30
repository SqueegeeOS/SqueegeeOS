import { ROUTES } from "@/lib/navigation/config";

export function safeHqReturnPath(value: string | string[] | undefined) {
  if (typeof value !== "string" || !value.startsWith("/hq/") || /[\\\u0000-\u001f]/.test(value)) return ROUTES.hqToday;
  try {
    const origin = "https://hq.invalid";
    const parsed = new URL(value, origin);
    return parsed.origin === origin && parsed.pathname.startsWith("/hq/") && parsed.pathname !== "/hq/"
      ? parsed.pathname + parsed.search + parsed.hash
      : ROUTES.hqToday;
  } catch {
    return ROUTES.hqToday;
  }
}
