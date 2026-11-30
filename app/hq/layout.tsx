import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./hq-theme.css";
import { PreloadPortalLoadingArtwork } from "@/components/portal/preload-portal-loading-artwork";

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function HeadquartersLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <>
      <PreloadPortalLoadingArtwork />
      <div className="squeegee-hq-theme hq-mobile-shell atlas-role-shell min-w-0 max-w-full overflow-x-clip">
        {children}
      </div>
    </>
  );
}
