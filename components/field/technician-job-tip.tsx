"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import {
  dollarsToTechnicianTipCents,
  type TechnicianJobTip,
} from "@/lib/field-operations/technician-job-tip";

type TipResponse = { tip?: TechnicianJobTip | null; error?: string };
const tipEndpoint = "/api/field/job-tips";

export function TechnicianJobTipEditor({ assignmentId }: { assignmentId: string }) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<TechnicianJobTip | null>(null);
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open || loaded) return;
    const controller = new AbortController();
    void fetch(`${tipEndpoint}?assignmentId=${encodeURIComponent(assignmentId)}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const body = await response.json() as TipResponse;
      if (!response.ok) throw new Error(body.error ?? "Could not load tips.");
      if (controller.signal.aborted) return;
      const tip = body.tip ?? null;
      setSaved(tip);
      setAmount(tip ? (tip.amountCents / 100).toFixed(2) : "");
      setError("");
      setLoaded(true);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load tips.");
    });
    return () => controller.abort();
  }, [assignmentId, attempt, loaded, open]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loaded || saving) return;
    const amountCents = dollarsToTechnicianTipCents(amount);
    setNotice("");
    if (amountCents === null) {
      setError("Enter a dollar amount, or 0 if there was no tip.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const response = await fetch(tipEndpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignmentId, amountCents }),
      });
      const body = await response.json() as TipResponse;
      if (!response.ok || !body.tip) throw new Error(body.error ?? "Tip could not be saved.");
      setSaved(body.tip);
      setAmount((body.tip.amountCents / 100).toFixed(2));
      setNotice(body.tip.amountCents === 0 ? "No tip recorded." : "Tip reported to HQ.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Tip could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const savedLabel = saved ? saved.amountCents === 0 ? " · No tip reported" : ` · $${(saved.amountCents / 100).toFixed(2)} reported` : " · Optional";
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-3 rounded-2xl border border-foreground/12 bg-background/60 p-4">
      <summary className="cursor-pointer text-sm font-medium text-foreground">Tips{savedLabel}</summary>
      <p className="mt-3 text-xs leading-relaxed text-muted">Record the total tip you received for this job. Skip if you’re unsure, or enter $0 if there was no tip. This only reports to HQ.</p>
      {loaded ? (
        <form onSubmit={(event) => void save(event)} className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-28 flex-1">
            <label htmlFor={inputId} className="block text-xs text-muted">Tip received ($)</label>
            <input
              id={inputId}
              required
              inputMode="decimal"
              value={amount}
              maxLength={8}
              disabled={saving}
              onChange={(event) => { setAmount(event.target.value); setNotice(""); setError(""); }}
              placeholder="0.00"
              className="mt-1 block min-h-11 w-full rounded-xl border border-foreground/15 bg-background px-3 text-sm text-foreground"
            />
          </div>
          <button type="submit" disabled={saving} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-background disabled:opacity-50">
            {saving ? "Saving…" : "Save tip"}
          </button>
        </form>
      ) : error ? (
        <button type="button" className="mt-3 min-h-11 rounded-xl border border-foreground/15 px-3 text-xs" onClick={() => { setError(""); setAttempt((previous) => previous + 1); }}>Retry</button>
      ) : (
        <p role="status" className="mt-3 text-xs text-muted">Loading tip…</p>
      )}
      {error ? <p role="alert" className="mt-3 text-xs text-danger">{error}</p> : null}
      {notice ? <p role="status" className="mt-3 text-xs text-success">{notice}</p> : null}
    </details>
  );
}
