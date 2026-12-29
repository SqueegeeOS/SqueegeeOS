"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { HqFounderNav } from "@/components/admin/hq-founder-nav";
import { AmbientStage } from "@/components/craft/ambient-stage";
import {
  canApprove, CONTENT_TYPES, contentDraftSchema, emptyDraft, MARKETING_BUCKET, MARKETING_UPLOAD_MAX_BYTES,
  mediaPreviewUrl, PLATFORM_LABELS, uploadMimeSchema,
  type ContentDraft, type MarketingDraft, type MarketingMedia, type MarketingQueue, type MediaRef, type Platform,
} from "@/lib/marketing/content-queue";

const endpoint = "/api/admin/marketing";
const channels = Object.keys(PLATFORM_LABELS) as Platform[];
const panel = "min-w-0 rounded-2xl border border-foreground/10 bg-surface-elevated p-4 sm:p-6";
const field = "mt-1 w-full min-h-11 rounded-xl border border-foreground/20 bg-background px-3 py-2 text-sm text-foreground";
const button = "min-h-11 rounded-xl border border-foreground/15 px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-40";
const primary = "min-h-11 rounded-xl bg-[#d7bc79] px-4 py-2 text-sm font-semibold text-[#102723] disabled:opacity-40";
const keyOf = (ref: MediaRef) => `${ref.source}:${ref.id}`;
const defaultCaptions = () => ({ ...emptyDraft.captions });
const templates: Record<ContentDraft["kind"], Partial<ContentDraft>> = {
  transformation: { title: "A real before & after", hook: "Look at the difference.", editNotes: "15–25 sec. Start with the actual before. Show the work and the after from the same angle. Use real images only; no simulated outcome. End with the SqueegeeKing logo and quote request." },
  education: { title: "A homeowner maintenance tip", hook: "Here's one thing to check before the next storm.", editNotes: "15–30 sec. Show the issue, explain what to look for from a safe area, and end with a practical next step. Avoid unsupported claims and risky demonstrations." },
  owner: { title: "Noah answers a homeowner question", hook: "Here's a question we get a lot.", editNotes: "15–30 sec. Use Noah's real talking clip. Tight opening, accurate on-screen captions, one simple takeaway and a call to request a quote." },
};
async function post(body: object) {
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? "Could not confirm the change.");
  return data;
}
function MediaPreview({ media, className = "" }: { media: MarketingMedia; className?: string }) {
  const url = mediaPreviewUrl(media);
  // Owner-only same-origin endpoint redirects to a short-lived signed private object.
  // Direct image source avoids the Next image optimizer caching protected media.
  return media.mimeType.startsWith("video/") ? <video src={url} controls preload="metadata" className={className} aria-label={media.label} />
    : // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={media.label} referrerPolicy="no-referrer" loading="lazy" className={className} />;
}
function CaptionPreview({ caption, platform, selected }: { caption: string; platform: Platform; selected: MediaRef[] }) {
  return <div className="mt-3 overflow-hidden rounded-2xl border border-foreground/15 bg-[#101d1b] text-[#f5f3e9]">
    <div className="border-b border-white/10 p-3 text-xs font-semibold">SqueegeeKing · {PLATFORM_LABELS[platform]} preview</div>
    <div className="grid min-h-24 place-items-center bg-[#203a31] px-4 py-5 text-center text-sm text-[#d9e6d9]">
      {selected.length ? `${selected.length} source asset${selected.length === 1 ? "" : "s"} selected. Review the sources below; this is not a rendered reel.` : "No media selected yet."}
    </div>
    <p className="min-h-20 whitespace-pre-wrap break-words p-4 text-sm leading-relaxed">{caption || "Your caption will appear here."}</p>
  </div>;
}
export function MarketingStudio() {
  const [queue, setQueue] = useState<MarketingQueue | null>(null);
  const [saved, setSaved] = useState<MarketingDraft | null>(null);
  const [working, setWorking] = useState<ContentDraft>({ ...emptyDraft, captions: defaultCaptions() });
  const [draftId, setDraftId] = useState<string | null>(null);
  const [platform, setPlatform] = useState<Platform>("instagram");
  const [rights, setRights] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [accuracy, setAccuracy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);

  const dirty = saved ? JSON.stringify(working) !== JSON.stringify(saved.content) : Boolean(working.title || working.hook || working.editNotes || working.media.length || working.plannedFor || working.kind !== emptyDraft.kind || Object.values(working.captions).some(Boolean));
  const allMedia = [...(queue?.uploads ?? []), ...(queue?.fieldGroups.flatMap(group => group.assets) ?? [])];
  const mediaMap = new Map(allMedia.map(asset => [keyOf(asset), asset]));
  function clearReview() { setRights(false); setPrivacy(false); setAccuracy(false); }

  useEffect(() => {
    const abort = new AbortController();
    void fetch(endpoint, { cache: "no-store", signal: abort.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (!abort.signal.aborted) setQueue(data);
    }).catch(err => { if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Could not load the private queue."); });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function edit(patch: Partial<ContentDraft>) {
    setWorking(current => ({ ...current, ...patch }));
    clearReview(); setMessage("");
  }
  function openDraft(draft: MarketingDraft | null, kind?: ContentDraft["kind"]) {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    setSaved(draft); setDraftId(draft?.id ?? null);
    setWorking(draft?.content ?? { ...emptyDraft, captions: defaultCaptions(), ...(kind ? { kind, ...templates[kind] } : {}) });
    clearReview(); setError(""); setMessage("");
  }
  function applySaved(draft: MarketingDraft) {
    setSaved(draft); setDraftId(draft.id); setWorking(draft.content); clearReview();
    setQueue(current => current && ({ ...current, drafts: [draft, ...current.drafts.filter(row => row.id !== draft.id)] }));
  }
  async function save() {
    if (busy) return;
    const parsed = contentDraftSchema.safeParse(working);
    if (!parsed.success) { setError("Enter a title and check the caption, media and planned time limits."); return; }
    const id = draftId ?? crypto.randomUUID();
    setDraftId(id); setBusy(true); setError(""); setMessage("");
    try {
      const data = await post(saved ? { action: "save", id, revision: saved.revision, content: parsed.data } : { action: "create", id, content: parsed.data });
      applySaved(data.draft);
      setMessage("Draft saved privately. Nothing was sent or scheduled.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save draft."); }
    finally { setBusy(false); }
  }
  async function review(approve: boolean) {
    if (!saved || dirty || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const data = await post(approve ? { action: "approve", id: saved.id, revision: saved.revision, review: { publicationRights: rights, privacyChecked: privacy, accurateAndFinal: accuracy } } : { action: "reopen", id: saved.id, revision: saved.revision });
      applySaved(data.draft);
      setMessage(approve ? "Reviewed and ready for handoff. NOT published or scheduled." : "Review withdrawn. Draft remains private.");
    } catch (err) { setError(err instanceof Error ? err.message : "Review could not be confirmed."); }
    finally { setBusy(false); }
  }
  function toggle(asset: MarketingMedia) {
    const exists = working.media.some(item => keyOf(item) === keyOf(asset));
    if (!exists && working.media.length === 8) { setError("Choose up to eight source assets."); return; }
    setError(""); edit({ media: exists ? working.media.filter(item => keyOf(item) !== keyOf(asset)) : [...working.media, { source: asset.source, id: asset.id }] });
  }
  async function upload() {
    if (!file || busy) return;
    const mime = uploadMimeSchema.safeParse(file.type);
    if (!mime.success || file.size <= 0 || file.size > MARKETING_UPLOAD_MAX_BYTES) {
      setError("Choose a JPEG, PNG, WebP, MP4 or MOV file up to 25 MB."); return;
    }
    setBusy(true); setMessage("Preparing private upload…"); setError("");
    try {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (!url || !anonKey) throw new Error("Private uploads are not configured.");
      const intent = await post({ action: "prepareUpload", mimeType: mime.data, sizeBytes: file.size });
      if (intent.bucket !== MARKETING_BUCKET) throw new Error("Invalid private upload destination.");
      setMessage("Uploading directly to private storage…");
      const storage = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(MARKETING_BUCKET);
      const result = await storage.uploadToSignedUrl(intent.path, intent.token, await file.arrayBuffer(), { contentType: mime.data, cacheControl: "0", upsert: false });
      if (result.error) throw new Error("Upload did not finish. Try again.");
      const finalized = await post({ action: "finishUpload", id: intent.id });
      const asset: MarketingMedia = finalized.asset;
      setQueue(current => current && ({ ...current, uploads: [asset, ...current.uploads.filter(row => row.id !== asset.id)] }));
      setFile(null); setMessage("Upload verified and saved in the private owner library. Select it below when ready.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not confirm upload."); setMessage(""); }
    finally { setBusy(false); }
  }
  async function copyCaption(channel: Platform) {
    if (!saved?.approvedAt || dirty || !saved.content.captions[channel]) return;
    try {
      await navigator.clipboard.writeText(saved.content.captions[channel]);
      setMessage(`Copied ${PLATFORM_LABELS[channel]} caption. Nothing was sent.`);
    } catch { setError("Clipboard unavailable; select and copy the caption text manually."); }
  }
  const ready = Boolean(saved?.approvedAt && !dirty);
  const mediaTile = (asset: MarketingMedia) => {
    const selected = working.media.some(ref => keyOf(ref) === keyOf(asset));
    return <div key={keyOf(asset)} className={`overflow-hidden rounded-xl border ${selected ? "border-[#d7bc79]" : "border-foreground/15"}`}>
      <MediaPreview media={asset} className="aspect-[4/3] w-full bg-background object-contain" />
      <button type="button" aria-pressed={selected} disabled={busy} onClick={() => toggle(asset)} className="min-h-11 w-full px-2 text-xs font-semibold">{selected ? "✓ Selected" : "Select"} · {asset.label}</button>
    </div>;
  };
  return <AmbientStage className="min-h-screen text-foreground">
    <main className="mx-auto max-w-6xl px-4 py-5 pb-24 sm:px-6 sm:py-7">
      <HqFounderNav />
      <header className="relative mt-7 overflow-hidden rounded-[2rem] border border-emerald-400/20 bg-[#102723] p-5 text-[#f6f6eb] sm:p-8">
        <p className="text-[10px] font-semibold uppercase tracking-[0.25em] text-emerald-200">HomeAtlas HQ · Growth</p>
        <h1 className="mt-3 font-serif text-4xl tracking-tight sm:text-6xl">Marketing Studio</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-emerald-100/80">Real work. Real stories. Turn Tyler’s job photos and Noah’s videos into a reviewed content queue, without opening a social feed.</p>
        <div className="mt-5 flex flex-wrap gap-2 text-xs font-semibold">
          <span className="rounded-full border border-emerald-200/25 px-3 py-2">Private workspace</span>
          <span className="rounded-full border border-[#d7bc79]/35 px-3 py-2 text-[#f5dca0]">External publishing not connected here</span>
        </div>
      </header>
      <div role="status" aria-live="polite" className="mt-3 space-y-2">
        {message && <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm">{message}</p>}
        {error && <p role="alert" className="rounded-xl border border-warning/30 p-3 text-sm text-warning">{error}</p>}
      </div>
      {!queue ? <p className="p-4 text-sm">{error ? "Refresh this page to retry." : "Opening private content queue…"}</p> : <>
        <section aria-label="Private drafts" className={`mt-5 ${panel}`}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><h2 className="font-serif text-2xl">Content queue</h2><p className="mt-1 text-xs text-muted">{queue.drafts.length} saved · {queue.drafts.filter(row => row.approvedAt).length} ready for handoff · no external posting status verified</p></div>
            <button className={button} disabled={busy} onClick={() => openDraft(null)}>New blank draft</button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">{(Object.keys(CONTENT_TYPES) as ContentDraft["kind"][]).map(kind =>
            <button key={kind} disabled={busy} type="button" onClick={() => openDraft(null, kind)} className="min-h-16 rounded-xl border border-foreground/15 p-3 text-left text-sm font-semibold"><span className="block text-[10px] uppercase tracking-widest text-muted">Start an idea</span>{CONTENT_TYPES[kind]}</button>)}</div>
          {queue.drafts.length ? <div className="mt-4 grid gap-2 sm:grid-cols-2">{queue.drafts.map(draft => <button key={draft.id} disabled={busy} aria-pressed={saved?.id === draft.id} className={`rounded-xl border p-3 text-left ${saved?.id === draft.id ? "border-accent/70" : "border-foreground/10"}`} onClick={() => openDraft(draft)}>
            <span className="block break-words font-semibold">{draft.content.title}</span><span className="block text-xs text-muted">{CONTENT_TYPES[draft.content.kind]} · {draft.approvedAt ? "Ready for handoff (not scheduled)" : "Draft"}</span>{draft.content.plannedFor && <span className="text-xs text-muted">Target: {draft.content.plannedFor.replace("T", " ")} PT</span>}
          </button>)}</div> : <p className="mt-4 text-sm text-muted">No drafts yet. Start with a real transformation, helpful tip, or owner video.</p>}
        </section>
        <div className="mt-5 grid min-w-0 gap-5 lg:grid-cols-[1fr_1fr]">
          <section aria-label="Edit draft" className={panel}>
            <h2 className="font-serif text-2xl">Build the post</h2>
            <p className="mb-4 mt-1 text-sm text-muted">{ready ? "Reviewed · editing will clear approval on save." : dirty ? "Unsaved changes" : saved ? "Private draft" : "New idea"}</p>
            <fieldset disabled={busy} className="space-y-3">
              <label className="block text-sm">Internal title<input className={field} maxLength={120} value={working.title} onChange={e => edit({ title: e.target.value })} /></label>
              <label className="block text-sm">Content type<select className={field} value={working.kind} onChange={e => edit({ kind: e.target.value as ContentDraft["kind"] })}>{Object.entries(CONTENT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="block text-sm">Opening hook<input className={field} maxLength={180} value={working.hook} onChange={e => edit({ hook: e.target.value })} /></label>
              <label className="block text-sm">Edit brief<textarea className={field} rows={4} maxLength={1600} value={working.editNotes} onChange={e => edit({ editNotes: e.target.value })} /></label>
              <label className="block text-sm">Target posting time (Pacific)<input type="datetime-local" className={field} value={working.plannedFor} onChange={e => edit({ plannedFor: e.target.value })} /></label>
              <p className="text-xs text-muted">Planning only. This time does not schedule anything on social media.</p>
              <label className="block text-sm">Platform<select className={field} value={platform} onChange={e => setPlatform(e.target.value as Platform)}>{channels.map(channel => <option value={channel} key={channel}>{PLATFORM_LABELS[channel]}{working.captions[channel] ? " · caption added" : ""}</option>)}</select></label>
              <label className="block text-sm">Caption for {PLATFORM_LABELS[platform]}<textarea className={field} rows={5} value={working.captions[platform]} maxLength={platform === "youtube" ? 100 : platform === "google" ? 1500 : 2200} onChange={e => edit({ captions: { ...working.captions, [platform]: e.target.value } })} /></label>
            </fieldset>
            <CaptionPreview caption={working.captions[platform]} platform={platform} selected={working.media}/>
            <button type="button" disabled={busy || !dirty || !working.title.trim()} onClick={() => void save()} className={`mt-4 w-full ${primary}`}>Save private draft</button>
          </section>
          <section aria-label="Private selected media" className={panel}>
            <h2 className="font-serif text-2xl">Media sources</h2>
            <p className="mt-1 text-xs text-muted">Source library stays private. Customer-visible evidence does not grant marketing permission. Photos and videos are not a rendered reel.</p>
            <h3 className="mt-5 text-sm font-semibold">Selected · {working.media.length}/8</h3>
            <div className="mt-2 grid grid-cols-2 gap-2">{working.media.map(ref => {
              const asset = mediaMap.get(keyOf(ref));
              return asset ? mediaTile(asset) : <div key={keyOf(ref)} className="rounded-xl border border-foreground/15 p-2 text-xs"><a href={mediaPreviewUrl(ref)} rel="noreferrer" target="_blank" className="underline">Open private source</a><button type="button" className="block min-h-11" disabled={busy} onClick={() => edit({ media: working.media.filter(item => keyOf(item) !== keyOf(ref)) })}>Remove</button></div>;
            })}</div>
            <h3 className="mt-6 text-sm font-semibold">Owner uploads</h3>
            <div className="mt-2 rounded-xl border border-foreground/10 p-3">
              <label className="block text-xs">Choose a photo or video (up to 25 MB)<input aria-label="Owner media file" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" className="mt-2 block w-full max-w-full text-xs" disabled={busy} onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
              <button className={`mt-3 ${button}`} disabled={!file || busy} onClick={() => void upload()}>Upload privately</button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">{queue.uploads.slice(0, 12).map(mediaTile)}</div>
            <h3 className="mt-6 text-sm font-semibold">Recent field evidence</h3>
            <p className="mt-1 text-xs text-muted">Open a visit to compare the real before and after. No customer names or addresses shown in this picker.</p>
            <div className="mt-2 space-y-2">{queue.fieldGroups.map((group, idx) => {
              const open = openGroup === group.fieldRecordId;
              return <div key={group.fieldRecordId} className="rounded-xl border border-foreground/10 p-2">
                <button type="button" aria-expanded={open} disabled={busy} className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm" onClick={() => setOpenGroup(open ? null : group.fieldRecordId)}><span>Visit {idx + 1} · {group.visitDate}</span><span className="text-xs text-muted">{group.assets.length} photos {open ? "−" : "+"}</span></button>
                {open && <div className="grid grid-cols-2 gap-2">{group.assets.map(mediaTile)}</div>}
              </div>;
            })}</div>
          </section>
        </div>
        <section aria-label="Owner review" className={`mt-5 ${panel}`}>
          <h2 className="font-serif text-2xl">Owner review & handoff</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">Nothing leaves HQ when you approve. This step clears a saved revision for a separate publishing handoff. No scheduler, actual publication, or advertising spend is initiated. If these are only source photos or clips, the finished edit still needs approval before any publication.</p>
          {ready ? <div className="mt-4 space-y-3">
            <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 font-semibold">✓ Ready for handoff · Not scheduled / not published</p>
            <p className="text-xs text-muted">Approved {new Date(saved!.approvedAt!).toLocaleString("en-US", { timeZone: "America/Los_Angeles" })} PT</p>
            <p className="text-xs text-muted">Target: {saved!.content.plannedFor ? saved!.content.plannedFor.replace("T", " ") + " PT" : "Not set"}</p>
            <div className="grid gap-2 sm:grid-cols-2">{channels.filter(channel => Boolean(saved!.content.captions[channel])).map(channel =>
              <div key={channel} className="rounded-xl border border-foreground/10 p-3">
                <h3 className="font-semibold text-sm">{PLATFORM_LABELS[channel]}</h3>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted">{saved!.content.captions[channel]}</p>
                <button type="button" disabled={busy} className={`mt-3 ${button}`} onClick={() => void copyCaption(channel)}>Copy caption only</button>
              </div>
            )}</div>
            <button className={button} disabled={busy} onClick={() => void review(false)}>Withdraw approval</button>
          </div> : <div className="mt-4 space-y-3">
            <fieldset className="space-y-3" disabled={busy || !saved || dirty || !canApprove(working)}>
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} className="mt-1 size-4 shrink-0" /> I have the necessary permission and publication rights for every selected source.</label>
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={privacy} onChange={e => setPrivacy(e.target.checked)} className="mt-1 size-4 shrink-0" /> I checked the actual media and captions for customer names, addresses, faces and identifying details. Remove embedded location metadata before any external export.</label>
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={accuracy} onChange={e => setAccuracy(e.target.checked)} className="mt-1 size-4 shrink-0" /> I reviewed this saved draft for accuracy and quality; every before/after depicts real work.</label>
            </fieldset>
            <p className="text-xs text-muted">{!saved || dirty ? "Save the exact draft before review." : !canApprove(working) ? "Select at least one source and write a platform caption." : "Any saved edit clears approval and requires another review."}</p>
            <button type="button" className={primary} disabled={busy || dirty || !saved || !canApprove(working) || !rights || !privacy || !accuracy} onClick={() => void review(true)}>Approve for handoff</button>
          </div>}
        </section>
      </>}
    </main>
  </AmbientStage>;
}
