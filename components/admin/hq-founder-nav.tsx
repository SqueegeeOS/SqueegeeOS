"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AtlasMark } from "@/components/theme/atlas-mark";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import {
  getRequestsInboxLastOpenedAt,
  hasUnreadRequests,
  markRequestsInboxOpened,
} from "@/lib/admin/requests-inbox-read-state";
import { ROUTES } from "@/lib/navigation/config";

function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

const FOUNDER_NAV_ITEMS = [
  { label: "Today", href: ROUTES.hqToday },
  { label: "Numbers", href: ROUTES.hqBusinessPulse },
  { label: "Dispatch", href: ROUTES.hqDispatch },
  { label: "Requests", href: ROUTES.hqPendingRequests, requests: true },
  { label: "Members", href: ROUTES.hqMembership },
  { label: "Growth", href: ROUTES.hqGrowth },
] as const;

const NAV_ICONS: Record<(typeof FOUNDER_NAV_ITEMS)[number]["label"], string> = {
  Today: "M3.5 6.5h13v10h-13zM6.5 4v4m7-4v4M3.5 9.5h13",
  Numbers: "M4 16h12M6 13V9m4 4V5m4 8V7",
  Dispatch: "M3 6h9v8H3zM12 9h3l2 3v2h-5M6 16h.01M14 16h.01",
  Requests: "M4 5h12v9h-7l-4 3v-3H4zM7 9h6",
  Members: "M10 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM5 16v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1",
  Growth: "M4 15 8.5 10.5l3 2.5L16 7m-4.5 0H16v4.5",
};

const MORE_NAV_GROUPS = [
  { label: "Operations", links: [
    { label: "Team", href: ROUTES.hqTechnicians },
    { label: "Atlas", href: ROUTES.hqAtlas },
    { label: "Inbox", href: ROUTES.hqCommunications },
    { label: "Care", href: ROUTES.hqAftercare },
  ] },
  { label: "Business", links: [
    { label: "Pulse", href: ROUTES.hqActivation },
    { label: "Sales", href: ROUTES.hqSales },
    { label: "Marketing Studio", href: "/hq/marketing" },
    { label: "Enroll", href: ROUTES.hqEnrollment },
    { label: "Billing", href: ROUTES.hqBilling },
  ] },
  { label: "Setup", links: [
    { label: "Jobber", href: ROUTES.hqJobber },
    { label: "Health", href: ROUTES.hqProductionHealth },
    { label: "Overview", href: ROUTES.hqOverview },
    { label: "Edit website", href: "/hq/website" },
  ] },
] as const;

function isActivePath(pathname: string, href: string) {
  return pathname === href || (href !== ROUTES.hq && pathname.startsWith(href + "/"));
}

export function HqFounderNav({ newCount: initialNewCount }: { newCount?: number }) {
  const pathname = usePathname();
  const more = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function closeOutside(e: PointerEvent) {
      const current = more.current;
      if (current?.open && e.target instanceof Node && !current.contains(e.target)) current.open = false;
    }
    function closeOnEscape(e: KeyboardEvent) {
      const current = more.current;
      if (e.key === "Escape" && current?.open) {
        current.open = false;
        current.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown",closeOutside);
    document.addEventListener("keydown",closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown",closeOutside);
      document.removeEventListener("keydown",closeOnEscape);
    };
  }, []);
  const [newCount, setNewCount] = useState(initialNewCount ?? 0);
  const [latestNewSubmittedAt, setLatestNewSubmittedAt] = useState<string | null>(
    null,
  );
  const [lastOpenedAt, setLastOpenedAt] = useState<string | null>(null);
  const onRequestsPage = pathname.startsWith(ROUTES.hqPendingRequests);

  const loadInboxMeta = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/lead-intakes", {
        headers: getAdminRequestHeaders(),
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        newCount?: number;
        latestNewSubmittedAt?: string | null;
      };
      setNewCount(data.newCount ?? 0);
      setLatestNewSubmittedAt(data.latestNewSubmittedAt ?? null);
    } catch {
      // Keep the last known values when the inbox is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    setLastOpenedAt(getRequestsInboxLastOpenedAt());
  }, []);

  useEffect(() => {
    void loadInboxMeta();
  }, [loadInboxMeta, initialNewCount]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      void loadInboxMeta();
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [loadInboxMeta]);

  useEffect(() => {
    if (!onRequestsPage) return;
    const openedAt = new Date().toISOString();
    markRequestsInboxOpened(openedAt);
    setLastOpenedAt(openedAt);
  }, [onRequestsPage]);

  const unread = hasUnreadRequests(
    newCount,
    latestNewSubmittedAt,
    lastOpenedAt,
  );

  return (
    <div className="hq-command-shell sticky top-[max(0.65rem,var(--safe-area-top))] z-50">
      <nav
        aria-label="Founder navigation"
        className="hq-command-bar flex min-h-[4rem] flex-wrap items-center gap-1.5 rounded-[1.35rem] border border-white/[0.09] bg-[#10221f] p-1.5 shadow-[0_18px_60px_rgba(0,0,0,0.34),inset_0_1px_0_rgba(255,248,235,0.055)] backdrop-blur-2xl"
      >
        <Link
          href={ROUTES.hqToday}
          aria-label="HomeAtlas headquarters"
          className="group flex min-h-[3rem] shrink-0 items-center gap-2 rounded-[1rem] border border-accent/15 bg-accent/[0.055] px-3 text-accent transition-[border-color,background-color,transform] duration-300 hover:border-accent/30 hover:bg-accent/[0.09] active:scale-[0.98]"
        >
          <span className="relative flex h-7 w-7 items-center justify-center rounded-full border border-accent/20 bg-black/20">
            <AtlasMark size={17} />
            <span
              className="hq-command-live absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[#10221f]"
              aria-hidden
            />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-[10px] font-semibold uppercase tracking-[0.13em]">SqueegeeKing</span>
            <span className="mt-1 text-[8px] font-medium uppercase tracking-[0.16em] text-muted">Headquarters</span>
          </span>
        </Link>

        <div aria-label="Daily work" className="order-last grid min-w-0 basis-full grid-cols-3 gap-0.5 min-[360px]:grid-cols-6 border-t border-white/[0.08] pt-1 md:order-none md:flex md:flex-1 md:basis-auto md:border-0 md:pt-0">
          {FOUNDER_NAV_ITEMS.map((item) => {
            const active = isActivePath(pathname,item.href);
            const isRequests = "requests" in item && item.requests;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={
                  isRequests && newCount > 0
                    ? `${item.label}, ${newCount} new${unread ? " unread" : ""}`
                    : item.label
                }
                className={cn(
                  "hq-command-link group relative inline-flex min-h-[3rem] min-w-0 flex-col items-center justify-center gap-0.5 md:flex-row md:gap-1 rounded-[0.95rem] px-0.5 text-[10px] sm:px-2 sm:text-[11px] font-medium tracking-[0.01em] transition-[color,background-color,transform] duration-300 active:scale-[0.98] md:px-2.5",
                  active
                    ? "bg-white/[0.075] text-foreground"
                    : "text-muted hover:bg-white/[0.035] hover:text-foreground",
                )}
              >
                {active ? (
                  <span
                    className="absolute inset-x-3 bottom-1 h-px bg-gradient-to-r from-transparent via-accent/80 to-transparent shadow-[0_0_10px_rgba(201,184,150,0.45)]"
                    aria-hidden
                  />
                ) : null}
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d={NAV_ICONS[item.label]} />
                </svg>
                <span>{item.label}</span>
                {isRequests && newCount > 0 ? (
                  <span
                    className={cn(
                      "absolute right-0.5 top-1 inline-flex min-w-[1.05rem] items-center justify-center rounded-full px-1 py-0.5 text-[8px] font-semibold leading-none md:static md:min-w-[1.25rem] md:px-1.5 md:text-[9px]",
                      unread
                        ? "bg-accent text-background shadow-[0_0_14px_rgba(201,184,150,0.32)]"
                        : "bg-white/[0.08] text-foreground/70",
                    )}
                  >
                    {newCount}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>

        <details ref={more} className="group/more ml-auto shrink-0 md:ml-0">
          <summary className={cn(
            "flex min-h-12 cursor-pointer list-none items-center gap-1.5 rounded-[0.95rem] px-3 text-xs font-semibold [&::-webkit-details-marker]:hidden",
            MORE_NAV_GROUPS.some(group=>group.links.some(link=>isActivePath(pathname,link.href))) ? "bg-white/[0.075] text-accent" : "text-muted hover:bg-white/[0.045] hover:text-foreground",
          )}>
            More <span aria-hidden className="text-[10px] transition-transform group-open/more:rotate-180">⌄</span>
          </summary>
          <div className="absolute inset-x-0 top-full z-50 mt-2 grid max-h-[min(75dvh,32rem)] gap-4 overflow-y-auto rounded-[1.3rem] border border-white/15 bg-[var(--hq-menu-surface,#141714)] p-4 shadow-2xl sm:left-auto sm:w-[34rem] sm:grid-cols-3">
            {MORE_NAV_GROUPS.map(group=><div key={group.label}>
              <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-accent/80">{group.label}</p>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-1">
                {group.links.map(link=><Link key={link.href} href={link.href}
                  aria-current={isActivePath(pathname,link.href)?"page":undefined}
                  onClick={()=>{if(more.current) more.current.open=false;}}
                  className={cn("flex min-h-10 items-center rounded-xl px-2.5 text-sm hover:bg-white/[0.055]",isActivePath(pathname,link.href)?"bg-white/[0.065] text-accent":"text-[#efeee5]")}
                >{link.label}</Link>)}
              </div>
            </div>)}
          </div>
        </details>

        <Link
          href={ROUTES.newPresentation}
          aria-label="Create a new presentation"
          className="group inline-flex min-h-[3rem] shrink-0 items-center justify-center gap-2 rounded-[1rem] border border-accent/25 bg-accent px-3.5 text-[11px] font-semibold text-background shadow-[0_10px_28px_rgba(0,0,0,0.3)] transition-[transform,box-shadow,opacity] duration-300 hover:opacity-95 hover:shadow-[0_14px_34px_rgba(0,0,0,0.36)] active:scale-[0.98] sm:px-4"
        >
          <span className="text-base font-light leading-none" aria-hidden>
            +
          </span>
          <span className="md:hidden">New</span><span className="hidden lg:inline">Presentation</span>
        </Link>
      </nav>
    </div>
  );
}
