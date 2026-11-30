import { NextResponse } from "next/server";
import { authorizeAdminRequest } from "@/lib/admin/server-auth";
import {
  loadAtlasPulseDashboard,
  loadAtlasPulseUniversalSearch,
} from "@/lib/activation/atlas-pulse-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  if (!authorizeAdminRequest(request.headers)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: HEADERS });
  }

  const url = new URL(request.url);
  try {
    if (url.searchParams.get("mode") === "search") {
      return NextResponse.json(
        await loadAtlasPulseUniversalSearch(url.searchParams.get("search") ?? ""),
        { headers: HEADERS },
      );
    }
    return NextResponse.json(await loadAtlasPulseDashboard(), { headers: HEADERS });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Atlas Pulse could not load";
    console.error("[atlas-pulse] load failed:", message);
    return NextResponse.json(
      { error: "Atlas Pulse could not load live operating data." },
      { status: 503, headers: HEADERS },
    );
  }
}
