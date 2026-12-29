import { beforeEach, describe, expect, it, vi } from "vitest";
import { createServiceRoleSupabaseClient } from "@/lib/persistence/supabase/client";
import { finishMarketingUpload, getMarketingQueue, saveMarketingDraft, setMarketingApproval, signMarketingMedia } from "./content-queue-server";
import { emptyDraft, MARKETING_BUCKET } from "./content-queue";

vi.mock("@/lib/persistence/supabase/client", () => ({ createServiceRoleSupabaseClient: vi.fn() }));
const id = "11111111-1111-4111-8111-111111111111";
const fieldId = "22222222-2222-4222-8222-222222222222";
const assignment = "33333333-3333-4333-8333-333333333333";
const objectId = "44444444-4444-4444-8444-444444444444";
const path = `assignments/${assignment}/records/${fieldId}/${objectId}.jpg`;
const photo = { id, field_record_id: fieldId, storage_path: path, mime_type: "image/jpeg", capture_type: "before", customer_visible: true, customer_name: "Never return this" };
const closeout = { field_record_id: fieldId, assignment_id: assignment, visit_date: "2026-12-26", customer_summary: "Never return this" };
const signedUrl = "https://private.invalid/signed";
const data = (value: unknown) => ({ data: value, error: null });
const sign = vi.fn();
const info = vi.fn();
const updates: Array<{ table: string; value: Record<string, unknown>; filters: Record<string, unknown> }> = [];
const rows: Record<string, unknown> = {};
function chained(table: string) {
  const filters: Record<string, unknown> = {};
  const get = () => data(rows[table]);
  const chain = {
    select: vi.fn(() => chain), order: vi.fn(() => chain), limit: vi.fn(() => Promise.resolve(get())),
    eq: vi.fn((key: string, value: unknown) => { filters[key] = value; return chain; }),
    not: vi.fn(() => chain), in: vi.fn(() => chain), is: vi.fn(() => chain),
    update: vi.fn((value: Record<string, unknown>) => { updates.push({ table, value, filters }); return chain; }),
    maybeSingle: vi.fn(() => Promise.resolve(get())),
    then: (resolve: (v: object) => void) => Promise.resolve(get()).then(resolve),
  };
  return chain;
}
beforeEach(() => {
  vi.resetAllMocks();
  updates.length = 0;
  Object.keys(rows).forEach(key => delete rows[key]);
  rows.homeatlas_technician_job_photos = photo;
  rows.homeatlas_technician_job_closeouts = closeout;
  sign.mockResolvedValue(data({ signedUrl }));
  info.mockResolvedValue(data({ size: 12, contentType: "video/mp4" }));
  vi.mocked(createServiceRoleSupabaseClient).mockReturnValue({
    from: (table: string) => chained(table),
    storage: { from: vi.fn(() => ({ createSignedUrl: sign, info })) },
  } as unknown as ReturnType<typeof createServiceRoleSupabaseClient>);
});

describe("private media resolution", () => {
  it("signs only a photo belonging to its exact field-record path for two minutes", async () => {
    expect(await signMarketingMedia({ source: "field", id })).toBe(signedUrl);
    expect(sign).toHaveBeenCalledExactlyOnceWith(path, 120);
    sign.mockClear();
    rows.homeatlas_technician_job_photos = { ...photo, storage_path: `assignments/${assignment}/records/fake/${objectId}.jpg` };
    expect(await signMarketingMedia({ source: "field", id })).toBeNull();
    expect(sign).not.toHaveBeenCalled();
    rows.homeatlas_technician_job_photos = { ...photo, storage_path: `assignments/${assignment}/records/${fieldId}/../secret.jpg` };
    expect(await signMarketingMedia({ source: "field", id })).toBeNull();
    expect(sign).not.toHaveBeenCalled();
  });
  it("returns a picker containing only media identifiers, date and non-identifying labels", async () => {
    rows.homeatlas_technician_job_photos = [photo];
    rows.homeatlas_technician_job_closeouts = [closeout];
    rows.hq_marketing_drafts = [];
    rows.hq_marketing_uploads = [];
    const queue = await getMarketingQueue();
    expect(queue.fieldGroups).toEqual([{ fieldRecordId: fieldId, visitDate: closeout.visit_date, assets: [{ source: "field", id, label: "Before", mimeType: "image/jpeg" }] }]);
    expect(JSON.stringify(queue)).not.toMatch(/Never return this|storage_path|customer_visible|customer_summary|customer_name|private\.invalid/);
    expect(sign).not.toHaveBeenCalled();
  });
  it("does not preview unfinalized uploads; verifies actual file size and type", async () => {
    rows.hq_marketing_uploads = { id, mime_type: "video/mp4", size_bytes: 12, completed_at: null };
    expect(await signMarketingMedia({ source: "upload", id })).toBeNull();
    expect(sign).not.toHaveBeenCalled();
    info.mockResolvedValueOnce(data({ size: 13, contentType: "video/mp4" }));
    await expect(finishMarketingUpload(id)).rejects.toThrow("incomplete");
    expect(updates).toHaveLength(0);
    expect(await finishMarketingUpload(id)).toEqual({ source: "upload", id, mimeType: "video/mp4", label: "Owner video" });
    expect(updates[0].table).toBe("hq_marketing_uploads");
    rows.hq_marketing_uploads = { id, mime_type: "video/mp4", size_bytes: 12, completed_at: "2026-12-29" };
    expect(await signMarketingMedia({ source: "upload", id })).toBe(signedUrl);
    expect(sign).toHaveBeenCalledExactlyOnceWith(`owner/${id}.mp4`, 120);
    expect(createServiceRoleSupabaseClient().storage.from).toHaveBeenCalledWith(MARKETING_BUCKET);
  });
  it("resaving a changed revision clears previous approval; review cannot approve empty captions", async () => {
    const content = { ...emptyDraft, title: "Draft", captions: { ...emptyDraft.captions, instagram: "Real window cleaning" }, media: [{ source: "field" as const, id }] };
    rows.hq_marketing_drafts = { id, revision: 1, content, approved_at: "2026-12-29", updated_at: "2026-12-29" };
    await saveMarketingDraft(id, 1, content);
    expect(updates[0].value).toMatchObject({ revision: 2, approved_at: null, content });
    expect(updates[0].filters).toMatchObject({ id, revision: 1 });
    rows.hq_marketing_drafts = { id, revision: 2, content: { ...content, captions: emptyDraft.captions }, approved_at: null, updated_at: "2026-12-29" };
    await expect(setMarketingApproval(id, 2, true)).rejects.toThrow("caption");
    expect(updates).toHaveLength(1);
  });
});
