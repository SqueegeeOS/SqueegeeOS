import "server-only";
import { unstable_cache } from "next/cache";
import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { defaultHomepageContent, homepageContentSchema, type HomepageContent, type HomepageEditorState } from "./homepage-content";

const table = "homepage_editor";
const rowId = "homepage";
export const HOMEPAGE_CONTENT_TAG = "public-homepage-content";

const columns = "revision,draft,published,published_at";
function readContent(data: unknown) {
  return data === null ? defaultHomepageContent : homepageContentSchema.parse(data);
}
function editorState(data: { revision: number; draft: unknown; published: unknown; published_at: string | null }): HomepageEditorState {
  return { revision: data.revision, draft: readContent(data.draft ?? data.published), published: readContent(data.published), publishedAt: data.published_at };
}

const readPublished = unstable_cache(async () => {
  const { data, error } = await createServiceRoleSupabaseClient().from(table).select("published")
    .eq("id", rowId).abortSignal(AbortSignal.timeout(2500)).single();
  if (error) throw new Error("Website content unavailable");
  return readContent(data.published);
}, [HOMEPAGE_CONTENT_TAG], { tags: [HOMEPAGE_CONTENT_TAG], revalidate: 60 });

export async function getPublishedHomepageContent() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return defaultHomepageContent;
  try { return await readPublished(); }
  catch { return defaultHomepageContent; }
}

export async function getHomepageEditorState() {
  const { data, error } = await createServiceRoleSupabaseClient().from(table).select(columns).eq("id", rowId).single();
  if (error) throw new Error("Website editor storage unavailable");
  return editorState(data);
}

export async function saveHomepageDraft(revision: number, draft: HomepageContent) {
  const { data, error } = await createServiceRoleSupabaseClient().from(table)
    .update({ revision: revision + 1, draft }).eq("id", rowId).eq("revision", revision).select(columns).maybeSingle();
  if (error) throw new Error("Website draft could not be saved");
  return data ? editorState(data) : null;
}

export async function publishHomepageDraft(revision: number) {
  const db = createServiceRoleSupabaseClient();
  const { data: saved, error: readError } = await db.from(table).select("draft")
    .eq("id", rowId).eq("revision", revision).maybeSingle();
  if (readError) throw new Error("Website draft could not be read");
  if (!saved?.draft) return null;
  const published = readContent(saved.draft);
  const { data, error } = await db.from(table)
    .update({ revision: revision + 1, published, published_at: new Date().toISOString() })
    .eq("id", rowId).eq("revision", revision).select(columns).maybeSingle();
  if (error) throw new Error("Website draft could not be published");
  return data ? editorState(data) : null;
}
