"use client";

import { useEffect, useState } from "react";
import { getAdminRequestHeaders } from "@/lib/admin/api-client";
import { addBriefDays } from "@/lib/field-operations/weekly-brief";

const archive = "/api/admin/weekly-brief/archive";
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const format = (s: string) => date.format(new Date(s + "T00:00:00Z"));

export function SavedWeeklyBriefs({ revision }: { revision: number }) {
  const [briefs, setBriefs] = useState<{ week_start: string; saved_at: string }[] | null>(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch(archive, { headers: getAdminRequestHeaders(), cache: "no-store", signal: abort.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Couldn’t load the PDF archive. Try refreshing HQ.");
        const result = await response.json();
        if (!abort.signal.aborted) {
          setBriefs(result.briefs);
          setError("");
        }
      })
      .catch(() => { if (!abort.signal.aborted) setError("Couldn’t load the PDF archive. Try refreshing HQ."); });
    return () => abort.abort();
  }, [revision]);

  async function download(week: string) {
    setDownloading(week);
    setError("");
    try {
      const response = await fetch(`${archive}?week=${encodeURIComponent(week)}`, {
        headers: getAdminRequestHeaders(), cache: "no-store",
      });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) {
        throw new Error("PDF unavailable");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `SqueegeeKing-Field-Brief-${week}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      setError("Couldn’t download that PDF. Refresh HQ and try again.");
    } finally {
      setDownloading(null);
    }
  }

  return <section aria-labelledby="saved-weekly-briefs" className="mt-5 rounded-2xl border border-foreground/10 bg-surface-elevated p-4 sm:p-6">
    <h2 id="saved-weekly-briefs" className="font-serif text-2xl">Saved weekly briefs</h2>
    <p className="mt-1 text-sm text-muted">Final PDFs only. These are saved copies, separate from the live report below.</p>
    {error && <p role="alert" className="mt-2 text-sm text-warning">{error}</p>}
    {!briefs && !error && <p role="status" className="mt-3 text-sm text-muted">Loading saved PDFs…</p>}
    {briefs?.length === 0 && <p className="mt-3 text-sm text-muted">No final PDFs saved yet.</p>}
    {!!briefs?.length && <ul className="mt-3 max-h-72 divide-y divide-foreground/10 overflow-y-auto">
      {briefs.map(({ week_start: start }) => {
        const end = addBriefDays(start, 6);
        const label = `${format(start)} – ${format(end)}, ${end.slice(0, 4)}`;
        return <li key={start} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="font-medium">{label}</span>
          <button type="button" disabled={downloading !== null} onClick={() => void download(start)}
            aria-label={`Download final PDF for ${label}`}
            className="min-h-11 shrink-0 rounded-xl border border-foreground/15 px-3 font-semibold text-accent hover:border-accent/50 disabled:opacity-50">
            {downloading === start ? "Downloading…" : "Download PDF"}
          </button>
        </li>;
      })}
    </ul>}
  </section>;
}
