import "server-only";
import { randomUUID } from "node:crypto";
import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { fieldAssignmentPhotoStoragePrefix, VISIT_MEDIA_BUCKET } from "@/lib/field-records/visit-field-record";
import { canApprove, contentDraftSchema, MARKETING_BUCKET, marketingUploadPath, uploadMimeSchema,
  type ContentDraft, type MarketingDraft, type MarketingMedia, type MarketingMediaGroup, type MarketingQueue, type MediaRef, type UploadMime,
} from "./content-queue";

const drafts = "hq_marketing_drafts";
const uploads = "hq_marketing_uploads";
const field = "homeatlas_technician_job_photos";
const closeouts = "homeatlas_technician_job_closeouts";
const columns = "id,revision,content,approved_at,updated_at";
type DraftRow = { id: string; revision: number; content: unknown; approved_at: string | null; updated_at: string };
type FieldPhoto = { id: string; field_record_id: string; storage_path: string; capture_type: string; mime_type: string };
type UploadRow = { id: string; mime_type: UploadMime; size_bytes: number; completed_at: string | null; created_at: string };

function asDraft(row: DraftRow): MarketingDraft {
  return { id: row.id, revision: row.revision, content: contentDraftSchema.parse(row.content), approvedAt: row.approved_at, updatedAt: row.updated_at };
}
function fieldPath(photo: FieldPhoto, assignmentId: string): string | null {
  const prefix = fieldAssignmentPhotoStoragePrefix({ fieldAssignmentId: assignmentId, fieldRecordId: photo.field_record_id });
  const object = photo.storage_path.startsWith(prefix) ? photo.storage_path.slice(prefix.length) : "";
  // Same closeout-only boundary as the existing owner field-record viewer.
  return /^[0-9a-f-]+\.(jpg|png|webp|heic|heif)$/i.test(object) ? photo.storage_path : null;
}
export function describeFieldPhoto(photo: FieldPhoto): MarketingMedia {
  return { source: "field", id: photo.id, label: photo.capture_type === "before" ? "Before" : photo.capture_type === "after" ? "After" : "Detail", mimeType: photo.mime_type };
}
function describeUpload(row: UploadRow): MarketingMedia {
  return { source: "upload", id: row.id, label: row.mime_type.startsWith("video/") ? "Owner video" : "Owner photo", mimeType: row.mime_type };
}
export async function getMarketingQueue(): Promise<MarketingQueue> {
  const db = createServiceRoleSupabaseClient();
  const [draftResult, closeoutResult, uploadResult] = await Promise.all([
    db.from(drafts).select(columns).order("updated_at", { ascending: false }).limit(200),
    db.from(closeouts).select("field_record_id,assignment_id,visit_date").order("created_at", { ascending: false }).limit(40),
    db.from(uploads).select("id,mime_type,size_bytes,completed_at,created_at").not("completed_at", "is", null).order("created_at", { ascending: false }).limit(100),
  ]);
  if (draftResult.error || closeoutResult.error || uploadResult.error) throw new Error("Marketing data unavailable.");
  const records = closeoutResult.data ?? [];
  const groups: MarketingMediaGroup[] = [];
  if (records.length) {
    const photos = await db.from(field).select("id,field_record_id,storage_path,mime_type,capture_type").in("field_record_id", records.map(row => row.field_record_id)).order("created_at");
    if (photos.error) throw new Error("Private field media unavailable.");
    for (const record of records) {
      const assets = (photos.data ?? []).filter(photo => photo.field_record_id === record.field_record_id && fieldPath(photo, record.assignment_id)).map(describeFieldPhoto);
      if (assets.length) groups.push({ fieldRecordId: record.field_record_id, visitDate: record.visit_date, assets });
    }
  }
  return { drafts: (draftResult.data ?? []).map(asDraft), fieldGroups: groups, uploads: (uploadResult.data as UploadRow[] ?? []).map(describeUpload) };
}
export async function signMarketingMedia(ref: MediaRef): Promise<string | null> {
  const db = createServiceRoleSupabaseClient();
  let path: string | null = null;
  let bucket: string;
  if (ref.source === "field") {
    const photo = await db.from(field).select("id,field_record_id,storage_path,capture_type,mime_type").eq("id", ref.id).maybeSingle();
    if (photo.error) throw new Error("Photo lookup failed.");
    if (!photo.data) return null;
    const record = await db.from(closeouts).select("assignment_id").eq("field_record_id", photo.data.field_record_id).maybeSingle();
    if (record.error) throw new Error("Field record lookup failed.");
    if (!record.data) return null;
    path = fieldPath(photo.data, record.data.assignment_id);
    bucket = VISIT_MEDIA_BUCKET;
  } else {
    const result = await db.from(uploads).select("id,mime_type,completed_at").eq("id", ref.id).maybeSingle();
    if (result.error) throw new Error("Upload lookup failed.");
    if (!result.data?.completed_at) return null;
    path = marketingUploadPath(ref.id, uploadMimeSchema.parse(result.data.mime_type));
    bucket = MARKETING_BUCKET;
  }
  if (!path) return null;
  const signed = await db.storage.from(bucket).createSignedUrl(path, 120);
  if (signed.error) throw new Error("Private preview unavailable.");
  return signed.data?.signedUrl ?? null;
}
async function validateMedia(content: ContentDraft) {
  // Validate references through the same private resolver; never accept arbitrary
  // storage paths, external URLs, or unfinalized upload IDs from the client.
  const urls = await Promise.all(content.media.map(signMarketingMedia));
  if (urls.some(url => !url)) throw new Error("An asset is missing or unavailable.");
}
export async function createMarketingDraft(id: string, content: ContentDraft) {
  await validateMedia(content);
  const result = await createServiceRoleSupabaseClient().from(drafts).insert({ id, content }).select(columns).single();
  if (result.error?.code === "23505") return null;
  if (result.error || !result.data) throw new Error("Could not save draft.");
  return asDraft(result.data);
}
export async function saveMarketingDraft(id: string, revision: number, content: ContentDraft) {
  await validateMedia(content);
  const result = await createServiceRoleSupabaseClient().from(drafts).update({ content, revision: revision + 1, approved_at: null, updated_at: new Date().toISOString() }).eq("id", id).eq("revision", revision).select(columns).maybeSingle();
  if (result.error) throw new Error("Could not save draft.");
  return result.data ? asDraft(result.data) : null;
}
export async function setMarketingApproval(id: string, revision: number, approve: boolean) {
  const db = createServiceRoleSupabaseClient();
  const current = await db.from(drafts).select(columns).eq("id", id).eq("revision", revision).maybeSingle();
  if (current.error) throw new Error("Draft lookup failed.");
  if (!current.data) return null;
  const draft = asDraft(current.data);
  if (approve) {
    if (!canApprove(draft.content)) throw new Error("Choose media and write at least one caption first.");
    await validateMedia(draft.content);
  }
  const now = new Date().toISOString();
  const result = await db.from(drafts).update({ revision: revision + 1, approved_at: approve ? now : null, updated_at: now }).eq("id", id).eq("revision", revision).select(columns).maybeSingle();
  if (result.error) throw new Error("Could not save review.");
  return result.data ? asDraft(result.data) : null;
}
export async function prepareMarketingUpload(mimeType: UploadMime, sizeBytes: number) {
  const db = createServiceRoleSupabaseClient();
  const id = randomUUID();
  const path = marketingUploadPath(id, mimeType);
  const signed = await db.storage.from(MARKETING_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (signed.error || !signed.data?.token) throw new Error("Could not prepare private upload.");
  const row = await db.from(uploads).insert({ id, mime_type: mimeType, size_bytes: sizeBytes });
  if (row.error) throw new Error("Could not prepare private upload.");
  return { id, path, token: signed.data.token, bucket: MARKETING_BUCKET };
}
export async function finishMarketingUpload(id: string) {
  const db = createServiceRoleSupabaseClient();
  const result = await db.from(uploads).select("id,mime_type,size_bytes,completed_at,created_at").eq("id", id).maybeSingle();
  if (result.error) throw new Error("Upload lookup failed.");
  if (!result.data) return null;
  const row = result.data as UploadRow;
  const path = marketingUploadPath(id, uploadMimeSchema.parse(row.mime_type));
  const info = await db.storage.from(MARKETING_BUCKET).info(path);
  if (info.error || !info.data || info.data.size !== row.size_bytes || info.data.contentType !== row.mime_type) throw new Error("The private upload is incomplete or has a different file type.");
  if (!row.completed_at) {
    const update = await db.from(uploads).update({ completed_at: new Date().toISOString() }).eq("id", id).is("completed_at", null);
    if (update.error) throw new Error("Could not confirm upload.");
  }
  return describeUpload(row);
}
