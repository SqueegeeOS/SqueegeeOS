import "server-only";

import { PUBLIC_SITE_URL } from "@/lib/brand/urls";
import { createLeadIntake } from "@/lib/acquisition/leads/repository";
import type { LeadIntakeRecord } from "@/lib/acquisition/lead-record";
import { sendLeadNotificationEmail } from "@/lib/acquisition/send-lead-notification-email";
import { runLeadAcknowledgementAutomation } from "@/lib/communications/lead-automation";
import { normalizeE164 } from "@/lib/communications/providers/contracts";
import { sendOwnerLeadSmsAlert as sendDurableOwnerLeadSmsAlert } from "@/lib/acquisition/send-owner-lead-sms-alert";
import { ensureLeadConversation } from "@/lib/communications/repository";
import { routeInboundLeadToConfiguredOwner } from "@/lib/sales/inbound-lead-routing-server";
import {
  metaLeadToIntakeInput,
  parseMetaLeadJson,
  type MetaLeadDetails,
  type MetaLeadWebhookReference,
  type MetaSmsConsentConfiguration,
} from "./meta-lead-ads";

export interface MetaLeadAdsConfiguration {
  appSecret: string;
  verifyToken: string;
  pageAccessToken: string;
  graphApiVersion: string;
  smsConsent: MetaSmsConsentConfiguration;
}

function csvSet(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function resolveMetaLeadAdsConfiguration(): MetaLeadAdsConfiguration | null {
  const appSecret = process.env.META_APP_SECRET?.trim() ?? "";
  const verifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ?? "";
  const pageAccessToken = process.env.META_PAGE_ACCESS_TOKEN?.trim() ?? "";
  const graphApiVersion = process.env.META_GRAPH_API_VERSION?.trim() ?? "";
  if (
    !appSecret ||
    !verifyToken ||
    !pageAccessToken ||
    !/^v\d+\.\d+$/.test(graphApiVersion)
  ) {
    return null;
  }
  return {
    appSecret,
    verifyToken,
    pageAccessToken,
    graphApiVersion,
    smsConsent: {
      approvedFormIds: csvSet(process.env.META_SMS_CONSENT_FORM_IDS),
      consentFieldNames: csvSet(process.env.META_SMS_CONSENT_FIELD_NAMES),
      disclosureVersion:
        process.env.META_SMS_CONSENT_DISCLOSURE_VERSION?.trim() || null,
    },
  };
}

async function fetchMetaLeadDetails(input: {
  reference: MetaLeadWebhookReference;
  config: MetaLeadAdsConfiguration;
  fetch?: typeof fetch;
}): Promise<MetaLeadDetails> {
  const fields = [
    "id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name",
    "campaign_id", "campaign_name", "form_id", "field_data",
  ].join(",");
  const url = new URL(
    `https://graph.facebook.com/${input.config.graphApiVersion}/${encodeURIComponent(input.reference.leadgenId)}`,
  );
  url.searchParams.set("fields", fields);
  const response = await (input.fetch ?? fetch)(url, {
    headers: { Authorization: `Bearer ${input.config.pageAccessToken}` },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`meta_lead_fetch_failed:${response.status}`);
  }
  let data: unknown;
  try {
    data = parseMetaLeadJson(await response.text());
  } catch {
    throw new Error("meta_lead_invalid_response");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("meta_lead_invalid_response");
  }
  return data as MetaLeadDetails;
}

export async function ingestMetaLead(input: {
  reference: MetaLeadWebhookReference;
  config: MetaLeadAdsConfiguration;
  fetch?: typeof fetch;
}): Promise<{ record: LeadIntakeRecord; duplicate: boolean }> {
  const details = await fetchMetaLeadDetails(input);
  const leadInput = metaLeadToIntakeInput({
    reference: input.reference,
    details,
    consent: input.config.smsConsent,
  });
  if (!leadInput) throw new Error("meta_lead_missing_required_contact_fields");
  const created = await createLeadIntake(leadInput);
  if (created.storage !== "supabase") throw new Error("meta_lead_cloud_storage_required");
  await routeInboundLeadToConfiguredOwner({
    leadIntakeId: created.record.id,
  }).catch(() => {
    console.warn("[meta-leads] automatic owner routing incomplete", {
      leadId: created.record.id,
    });
  });
  await ensureLeadConversation({
    leadIntakeId: created.record.id,
    subject: `Facebook lead · ${created.record.name}`,
  });
  return { record: created.record, duplicate: created.duplicate };
}

function ownerAlertPhone(): string | null {
  const first = process.env.LEAD_NOTIFY_SMS?.split(",")[0]?.trim();
  return normalizeE164(first);
}

function ownerAlertBody(lead: LeadIntakeRecord): string {
  // Keep personal contact info inside authenticated HQ, not on a lock screen.
  const leadUrl = `${PUBLIC_SITE_URL}/hq/requests/${encodeURIComponent(lead.id)}`;
  return `New Facebook lead.\n${leadUrl}`;
}

export async function sendOwnerLeadSmsAlert(
  lead: LeadIntakeRecord,
): Promise<{ sent: boolean; reason?: string }> {
  const to = ownerAlertPhone();
  if (!to) return { sent: false, reason: "LEAD_NOTIFY_SMS not configured" };
  return sendDurableOwnerLeadSmsAlert(lead, { to, body: ownerAlertBody(lead) });
}

export async function runMetaLeadPostSaveAutomation(
  lead: LeadIntakeRecord,
  options: { notifyFounderByEmail?: boolean } = {},
): Promise<void> {
  const tasks: Array<Promise<unknown>> = [
    sendOwnerLeadSmsAlert(lead).then((result) => {
      if (!result.sent) {
        console.warn("[meta-leads] owner SMS not sent", {
          leadId: lead.id,
          reason: result.reason ?? "unknown",
        });
      }
    }),
  ];

  // Reconnecting Facebook for owner alerts must not activate the existing
  // global lead acknowledgement rules or send extra founder notifications.
  if (process.env.META_LEAD_ADDITIONAL_NOTIFICATIONS_ENABLED?.trim().toLowerCase() === "true") {
    tasks.push(runLeadAcknowledgementAutomation(lead));
    if (options.notifyFounderByEmail !== false) {
      tasks.push(sendLeadNotificationEmail(lead));
    }
  }
  const results = await Promise.allSettled(tasks);
  if (results.some((result) => result.status === "rejected")) {
    console.warn("[meta-leads] post-save automation incomplete", { leadId: lead.id });
  }
}
