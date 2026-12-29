import { z } from "zod";

export const MARKETING_BUCKET = "homeatlas-marketing-private";
export const MARKETING_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const PLATFORM_LABELS = {
  instagram: "Instagram", facebook: "Facebook", youtube: "YouTube Shorts", tiktok: "TikTok", google: "Google Business Profile",
} as const;
export const CONTENT_TYPES = {
  transformation: "Before & after", education: "Homeowner tip", owner: "Noah on camera",
} as const;
export type Platform = keyof typeof PLATFORM_LABELS;
export const mediaRefSchema = z.strictObject({ source: z.enum(["field", "upload"]), id: z.uuid() });
export const uploadMimeSchema = z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime"]);
export type UploadMime = z.infer<typeof uploadMimeSchema>;
const mediaExtension: Record<UploadMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov" };
export function marketingUploadPath(id: string, mime: UploadMime) {
  return `owner/${z.uuid().parse(id)}.${mediaExtension[mime]}`;
}
export function isValidPacificPlan(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const timestamp = new Date(value + ":00Z");
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString().slice(0, 16) === value;
}
export const contentDraftSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  kind: z.enum(["transformation", "education", "owner"]),
  hook: z.string().trim().max(180),
  editNotes: z.string().trim().max(1600),
  captions: z.strictObject({
    instagram: z.string().trim().max(2200), facebook: z.string().trim().max(2200),
    youtube: z.string().trim().max(100), tiktok: z.string().trim().max(2200), google: z.string().trim().max(1500),
  }),
  media: z.array(mediaRefSchema).max(8).refine(refs => new Set(refs.map(ref => `${ref.source}:${ref.id}`)).size === refs.length, "Choose each asset once."),
  plannedFor: z.union([z.literal(""), z.string().refine(isValidPacificPlan)]),
});
export type ContentDraft = z.infer<typeof contentDraftSchema>;
export type MediaRef = z.infer<typeof mediaRefSchema>;
export type MarketingDraft = {
  id: string; revision: number; content: ContentDraft; approvedAt: string | null; updatedAt: string;
};
export type MarketingMedia = MediaRef & { label: string; mimeType: string };
export type MarketingMediaGroup = { fieldRecordId: string; visitDate: string; assets: MarketingMedia[] };
export type MarketingQueue = { drafts: MarketingDraft[]; fieldGroups: MarketingMediaGroup[]; uploads: MarketingMedia[] };
export const emptyDraft: ContentDraft = {
  title: "", kind: "transformation", hook: "", editNotes: "", media: [], plannedFor: "",
  captions: { instagram: "", facebook: "", youtube: "", tiktok: "", google: "" },
};
export const approvalSchema = z.strictObject({
  publicationRights: z.literal(true),
  privacyChecked: z.literal(true),
  accurateAndFinal: z.literal(true),
});
export function canApprove(content: ContentDraft): boolean {
  return content.media.length > 0 && Object.values(content.captions).some(Boolean);
}
const revision = z.number().int().min(0).max(2147483646);
export const queueActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), id: z.uuid(), content: contentDraftSchema }),
  z.strictObject({ action: z.literal("save"), id: z.uuid(), revision, content: contentDraftSchema }),
  z.strictObject({ action: z.literal("approve"), id: z.uuid(), revision, review: approvalSchema }),
  z.strictObject({ action: z.literal("reopen"), id: z.uuid(), revision }),
  z.strictObject({ action: z.literal("prepareUpload"), mimeType: uploadMimeSchema, sizeBytes: z.number().int().positive().max(MARKETING_UPLOAD_MAX_BYTES) }),
  z.strictObject({ action: z.literal("finishUpload"), id: z.uuid() }),
]);
export function mediaPreviewUrl(ref: MediaRef) {
  return `/api/admin/marketing?source=${ref.source}&id=${encodeURIComponent(ref.id)}`;
}
