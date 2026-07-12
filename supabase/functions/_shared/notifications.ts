// Shared notification dispatch logic — the "send-notification function"
// referenced throughout docs/04-API-SPEC.md. Inlined here (no HTTP hop) so
// request-approval, respond-approval, sync-sale, and the cron functions can
// call it directly; `supabase/functions/send-notification/index.ts` is a
// thin HTTP wrapper around the same code for external/manual invocation.
//
// docs/07-NOTIFICATIONS.md §1: "In-app = source of truth." The notifications
// row is always inserted first; a WhatsApp failure must never block that
// row from existing (caught + swallowed into status='failed').

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { NotificationChannel, NotificationType } from "./types.ts";

// Meta template names — must be pre-approved in Meta Business Suite as
// "utility" category templates (docs/07-NOTIFICATIONS.md §2) before use.
// Each template is assumed to take a single body placeholder {{1}} carrying
// the full formatted message text (see docs/07 §3 for the message copy) —
// this keeps the mapping simple and avoids hardcoding per-template
// parameter counts that can't be verified without the actual Meta template
// definitions. Override via WHATSAPP_TEMPLATE_MAP env (JSON) if templates
// are registered under different names.
const DEFAULT_WHATSAPP_TEMPLATE_MAP: Record<NotificationType, string> = {
  write_off_approval: "azza_write_off_approval",
  write_off_decided: "azza_write_off_decided",
  transfer_approval: "azza_transfer_approval",
  transfer_decided: "azza_transfer_decided",
  low_stock: "azza_low_stock_alert",
  expiry_alert: "azza_expiry_alert",
  stock_discrepancy: "azza_stock_discrepancy",
  daily_summary: "azza_daily_summary",
};

function getTemplateMap(): Record<string, string> {
  const raw = Deno.env.get("WHATSAPP_TEMPLATE_MAP");
  if (!raw) return DEFAULT_WHATSAPP_TEMPLATE_MAP;
  try {
    return { ...DEFAULT_WHATSAPP_TEMPLATE_MAP, ...JSON.parse(raw) };
  } catch {
    console.error("[notifications] WHATSAPP_TEMPLATE_MAP env is not valid JSON, using defaults");
    return DEFAULT_WHATSAPP_TEMPLATE_MAP;
  }
}

export interface SendNotificationInput {
  recipient_user_id: string;
  type: NotificationType;
  message: string;
  channel: NotificationChannel;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
}

/**
 * Inserts the notifications row (source of truth, always happens), then
 * best-effort dispatches over WhatsApp if the channel calls for it.
 */
export async function sendNotification(
  supabase: SupabaseClient,
  input: SendNotificationInput,
) {
  const { data: notification, error } = await supabase
    .from("notifications")
    .insert({
      type: input.type,
      recipient_user_id: input.recipient_user_id,
      channel: input.channel,
      message: input.message,
      related_entity_type: input.related_entity_type ?? null,
      related_entity_id: input.related_entity_id ?? null,
      status: "pending",
    })
    .select()
    .single();

  if (error) throw error;

  const wantsWhatsApp = input.channel === "whatsapp" || input.channel === "both";

  if (!wantsWhatsApp) {
    // in_app only — nothing further to dispatch, mark as sent immediately.
    await supabase
      .from("notifications")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", notification.id);
    return notification;
  }

  try {
    const { data: recipient, error: userError } = await supabase
      .from("users")
      .select("phone")
      .eq("id", input.recipient_user_id)
      .single();

    if (userError) throw userError;
    if (!recipient?.phone) {
      throw new Error("Recipient has no phone number on file");
    }

    await sendWhatsAppTemplateMessage(recipient.phone, input.type, input.message);

    await supabase
      .from("notifications")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", notification.id);
  } catch (waError) {
    // Never let a WhatsApp failure block the in-app row that already
    // exists — just record the failure.
    console.error("[notifications] WhatsApp dispatch failed:", waError);
    await supabase.from("notifications").update({ status: "failed" }).eq("id", notification.id);
  }

  return notification;
}

async function sendWhatsAppTemplateMessage(
  phone: string,
  type: NotificationType,
  bodyText: string,
): Promise<void> {
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const apiVersion = Deno.env.get("WHATSAPP_API_VERSION") ?? "v20.0";

  if (!phoneNumberId || !accessToken) {
    throw new Error("Missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN env vars");
  }

  const templateName = getTemplateMap()[type];
  if (!templateName) {
    throw new Error(`No WhatsApp template mapped for notification type: ${type}`);
  }

  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: normalizeIndonesianPhone(phone),
      type: "template",
      template: {
        name: templateName,
        language: { code: "id" },
        components: [
          {
            type: "body",
            parameters: [{ type: "text", text: bodyText }],
          },
        ],
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "<no body>");
    throw new Error(`WhatsApp Cloud API error (${res.status}): ${errBody}`);
  }
}

/** Meta expects E.164 digits without a leading '+'. Converts local 08xx -> 628xx. */
function normalizeIndonesianPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("62")) return digits;
  return digits;
}
