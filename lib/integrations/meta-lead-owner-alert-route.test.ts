import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateLeadIntakeInput, LeadIntakeRecord } from "@/lib/acquisition/lead-record";

const mocks = vi.hoisted(() => ({
  after: vi.fn<(work: () => Promise<void>) => void>(),
  lead: vi.fn(),
  proof: vi.fn(),
  route: vi.fn(),
  conversation: vi.fn(),
  acknowledge: vi.fn(),
  founderEmail: vi.fn(),
  supabase: vi.fn(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: mocks.after,
}));
vi.mock("@/lib/acquisition/leads/repository", () => ({ createLeadIntake: mocks.lead }));
vi.mock("@/lib/acquisition/send-lead-notification-email", () => ({ sendLeadNotificationEmail: mocks.founderEmail }));
vi.mock("@/lib/communications/lead-automation", () => ({ runLeadAcknowledgementAutomation: mocks.acknowledge }));
vi.mock("@/lib/communications/repository", () => ({ ensureLeadConversation: mocks.conversation }));
vi.mock("@/lib/sales/inbound-lead-routing-server", () => ({ routeInboundLeadToConfiguredOwner: mocks.route }));
vi.mock("@/lib/integrations/meta-webhook-readiness", () => ({ recordCurrentMetaWebhookProof: mocks.proof }));
vi.mock("@/lib/persistence/supabase/client", () => ({ createServiceRoleSupabaseClient: mocks.supabase }));
vi.mock("@/lib/communications/service", () => ({
  getCommunicationsConfiguration: () => ({ sms: { configured: true } }),
}));

import { POST } from "@/app/api/integrations/meta/leads/route";

const secret = "fixture-only-secret";
const id = "b6e171be-187a-4bfe-b880-4aabc74bb792";
const owner = "+15305550123";
const customer = "+15305550199";
const body = JSON.stringify({
  object: "page",
  entry: [{ id: "page-1", changes: [{ field: "leadgen", value: { leadgen_id: "lead-1", form_id: "form-1" } }] }],
});
const providerMessageId = "SM" + "a".repeat(32);
const graph = vi.fn();
const twilio = vi.fn();
let ownerStatus: string | null;
let saved: LeadIntakeRecord | null;

function webhook(signed = true, payload = body) {
  return new Request("https://www.squeegeeking.net/api/integrations/meta/leads", {
    method: "POST",
    body: payload,
    headers: {
      "x-hub-signature-256": signed
        ? "sha256=" + createHmac("sha256", secret).update(payload).digest("hex")
        : "invalid",
    },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const [key, value] of Object.entries({
    META_APP_SECRET: secret,
    META_WEBHOOK_VERIFY_TOKEN: "fixture-token",
    META_PAGE_ACCESS_TOKEN: "fixture-page-token",
    META_GRAPH_API_VERSION: "v25.0",
    META_SMS_CONSENT_FORM_IDS: "form-1",
    META_SMS_CONSENT_FIELD_NAMES: "sms_consent",
    META_SMS_CONSENT_DISCLOSURE_VERSION: "fixture-consent",
    META_LEAD_ADDITIONAL_NOTIFICATIONS_ENABLED: "",
    LEAD_NOTIFY_SMS: `${owner},+15305550177`,
    TWILIO_ACCOUNT_SID: "AC" + "1".repeat(32),
    TWILIO_AUTH_TOKEN: "fixture-twilio-token",
    TWILIO_MESSAGING_SERVICE_SID: "MG" + "2".repeat(32),
    TWILIO_STATUS_CALLBACK_URL: "https://www.squeegeeking.net/api/integrations/twilio/status",
  })) vi.stubEnv(key, value);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ownerStatus = null;
  saved = null;
  mocks.route.mockResolvedValue(undefined);
  mocks.lead.mockImplementation(async (input: CreateLeadIntakeInput) => {
    if (saved) return { record: saved, storage: "supabase", duplicate: true };
    saved = {
      ...input,
      id,
      status: "new",
      submittedAt: "2026-11-29T21:00:00Z",
      smsConsentRecordedAt: "2026-11-29T21:00:00Z",
    } as LeadIntakeRecord;
    return { record: saved, storage: "supabase", duplicate: false };
  });
  mocks.supabase.mockReturnValue({
    from: (table: string) => {
      expect(table).toBe("lead_intakes");
      return {
        update: (values: { owner_sms_alert_status: string; owner_sms_alert_provider_id?: string }) => ({
          eq: (column: string, leadId: string) => {
            expect(column).toBe("id");
            expect(leadId).toBe(id);
            if (values.owner_sms_alert_status === "sending") {
              return {
                or: (filter: string) => {
                  expect(filter).toBe("owner_sms_alert_status.is.null,owner_sms_alert_status.eq.failed");
                  return {
                    select: () => ({
                      maybeSingle: async () => {
                        if (ownerStatus !== null && ownerStatus !== "failed") {
                          return { data: null, error: null };
                        }
                        ownerStatus = "sending";
                        return { data: { id }, error: null };
                      },
                    }),
                  };
                },
              };
            }
            ownerStatus = values.owner_sms_alert_status;
            expect(values.owner_sms_alert_provider_id).toBe(providerMessageId);
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
  });
  graph.mockImplementation(async () => Response.json({
    id: "lead-1",
    form_id: "form-1",
    field_data: [
      { name: "full_name", values: ["Fixture Lead"] },
      { name: "phone_number", values: [customer] },
      { name: "email", values: ["lead@example.test"] },
      { name: "sms_consent", values: ["Yes"] },
    ],
  }));
  twilio.mockImplementation(async () => Response.json({ sid: providerMessageId, status: "queued" }));
  vi.stubGlobal("fetch", (value: URL | string, options?: RequestInit) => {
    const url = new URL(value);
    if (url.hostname === "graph.facebook.com") return graph(url, options);
    if (url.hostname === "api.twilio.com") return twilio(url, options);
    throw new Error("Unexpected external request in fixture");
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("signed Meta lead to private owner SMS", () => {
  it("saves first, texts only the owner once even on overlapping duplicate callbacks", async () => {
    expect((await POST(webhook())).status).toBe(202);
    expect(saved?.smsConsentStatus).toBe("opted_in");
    expect((await (await POST(webhook())).json()).duplicates).toBe(1);
    expect(twilio).not.toHaveBeenCalled();

    await Promise.all(mocks.after.mock.calls.map(([work]) => work()));
    expect(ownerStatus).toBe("accepted");
    expect(twilio).toHaveBeenCalledTimes(1);
    const form = new URLSearchParams(twilio.mock.calls[0]?.[1]?.body);
    expect(form.get("To")).toBe(owner);
    expect(form.get("Body")).toBe(`New Facebook lead.\nhttps://www.squeegeeking.net/hq/requests/${id}`);
    expect(form.get("Body")).not.toContain(customer);
    expect(form.get("Body")).not.toContain("Fixture Lead");
    expect(mocks.acknowledge).not.toHaveBeenCalled();
    expect(mocks.founderEmail).not.toHaveBeenCalled();
  });
  it("retrieves the exact lead when Meta sends a numeric, over-53-bit ID", async () => {
    const nativeEvent = '{"object":"page","entry":[{"id":153125381133,"changes":[{"field":"leadgen","value":{"leadgen_id":98765432101234567,"form_id":12312312312}}]}]}';
    graph.mockResolvedValueOnce(new Response('{"id":98765432101234567,"form_id":12312312312,"field_data":[{"name":"full_name","values":["Fixture Lead"]},{"name":"phone_number","values":["+15305550199"]}]}'));
    expect((await POST(webhook(true, nativeEvent))).status).toBe(202);
    expect(graph.mock.calls[0]?.[0]?.pathname).toBe("/v25.0/98765432101234567");
    expect(saved).toMatchObject({
      externalLeadId: "98765432101234567",
      sourcePageId: "153125381133",
      sourceFormId: "12312312312",
    });
    await mocks.after.mock.calls[0]?.[0]();
    expect(twilio).toHaveBeenCalledTimes(1);
  });

  it("does not send when the owner destination is missing", async () => {
    vi.stubEnv("LEAD_NOTIFY_SMS", "");
    expect((await POST(webhook())).status).toBe(202);
    await mocks.after.mock.calls[0]?.[0]();
    expect(twilio).not.toHaveBeenCalled();
    expect(mocks.acknowledge).not.toHaveBeenCalled();
    expect(mocks.founderEmail).not.toHaveBeenCalled();
  });
  it("rejects an unsigned event before touching the lead or any external provider", async () => {
    expect((await POST(webhook(false))).status).toBe(401);
    expect(mocks.proof).not.toHaveBeenCalled();
    expect(mocks.lead).not.toHaveBeenCalled();
    expect(graph).not.toHaveBeenCalled();
    expect(twilio).not.toHaveBeenCalled();
  });
  it("keeps extra notifications behind explicit configuration and sends founder email only on initial ingestion", async () => {
    vi.stubEnv("META_LEAD_ADDITIONAL_NOTIFICATIONS_ENABLED", "true");
    expect((await POST(webhook())).status).toBe(202);
    expect((await POST(webhook())).status).toBe(202);
    await Promise.all(mocks.after.mock.calls.map(([work]) => work()));
    expect(twilio).toHaveBeenCalledTimes(1);
    expect(mocks.founderEmail).toHaveBeenCalledTimes(1);
    expect(mocks.acknowledge).toHaveBeenCalledTimes(2);
  });
});
