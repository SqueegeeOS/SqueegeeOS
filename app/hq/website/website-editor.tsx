"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AtlasGlass } from "@/app/atlas-glass/atlas-glass";
import {
  homepageContentSchema, homepageFieldLabels, homepagePhotos,
  type HomepageContent, type HomepageEditorState, type HomepageField,
} from "@/lib/marketing/homepage-content";
import styles from "./website-editor.module.css";

const api = "/api/admin/website";
const equal = (a: HomepageContent, b: HomepageContent) =>
  (Object.keys(homepageFieldLabels) as HomepageField[]).every((key) => a[key] === b[key]);

export function HomepageEditor() {
  const [saved, setSaved] = useState<HomepageEditorState | null>(null);
  const [working, setWorking] = useState<HomepageContent | null>(null);
  const [field, setField] = useState<HomepageField | null>(null);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [confirmPublish, setConfirmPublish] = useState(false);
  const panel = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch(api, { signal: abort.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!abort.signal.aborted) {
          setSaved(data);
          setWorking(data.draft);
        }
      } catch (err) {
        if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Could not open the website editor.");
      }
    })();
    return () => abort.abort();
  }, []);

  const dirty = Boolean(working && saved && !equal(working, saved.draft));
  const pending = Boolean(saved && !equal(saved.draft, saved.published));
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function openField(next: HomepageField) {
    setField(next);
    panel.current?.showModal();
  }

  async function submit(action: "save" | "publish") {
    if (!saved || !working || busy) return;
    setError("");
    setStatus("");
    setConfirmPublish(false);
    const draft = homepageContentSchema.safeParse(working);
    if (action === "save" && !draft.success) {
      const key = draft.error.issues[0]?.path[0] as HomepageField | undefined;
      setError(key ? `Check “${homepageFieldLabels[key]}” for missing or overly long text.` : "Check the website text.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "save"
          ? { action, revision: saved.revision, draft: draft.data }
          : { action, revision: saved.revision }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setSaved(data);
      setWorking(data.draft);
      setStatus(action === "save" ? "Draft saved. Your live website hasn’t changed." : "Published to your live homepage.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm the change. Reload to check the current version.");
    } finally {
      setBusy(false);
    }
  }

  return <div className={styles.editor}>
    <header className={styles.toolbar}>
      <div className={styles.heading}>
        <Link href="/hq/today">HQ</Link>
        <h1>Website editor</h1>
        <p>{preview ? "Private preview · nothing here goes live until you publish." : "Tap an outlined item on your homepage to edit it."}</p>
      </div>
      {saved && <div className={styles.actions}>
        <button type="button" onClick={() => setPreview(!preview)} aria-pressed={preview}>{preview ? "Back to editing" : "Preview"}</button>
        <button type="button" disabled={busy || !dirty} onClick={() => void submit("save")}>Save draft</button>
        <button className={styles.publish} type="button" disabled={busy || dirty || !pending} onClick={() => setConfirmPublish(true)}>Publish</button>
      </div>}
      {confirmPublish && <div className={styles.confirm}>
        <strong>Publish the saved homepage draft to squeegeeking.net?</strong>
        <button type="button" onClick={() => setConfirmPublish(false)}>Cancel</button>
        <button className={styles.publish} type="button" onClick={() => void submit("publish")}>Publish to live site</button>
      </div>}
      {status && <div role="status">{status}</div>}
      {error && <div role="alert" className={styles.error}>{error}</div>}
    </header>
    {working ? <AtlasGlass content={working} onEdit={preview || busy ? undefined : openField} /> : !error && <p className={styles.loading}>Opening your homepage…</p>}
    <dialog ref={panel} className={styles.dialog} aria-labelledby="website-field-title" onClose={() => setField(null)}>
      {field && working && <>
        <h2 id="website-field-title">{homepageFieldLabels[field]}</h2>
        {field === "photo" ? <>
          <p>Choose an image already on your website.</p>
          <div className={styles.photos}>
            {homepagePhotos.map((photo) => <button type="button" key={photo.key} aria-pressed={working.photo === photo.key}
              onClick={() => setWorking({ ...working, photo: photo.key })}>
              <Image src={photo.path} width={144} height={86} alt="" />
              <span>{photo.name}</span>
            </button>)}
          </div>
        </> : <textarea rows={field === "body" || field === "servicesIntro" ? 5 : 2}
          aria-labelledby="website-field-title" value={working[field]}
          onChange={(event) => setWorking({ ...working, [field]: event.target.value })} maxLength={360} />}
        <button type="button" className={styles.publish} onClick={() => panel.current?.close()}>Done</button>
      </>}
    </dialog>
  </div>;
}
