// POST /send-notification
// docs/04-API-SPEC.md
//
// Thin HTTP wrapper around _shared/notifications.ts. Called from cron jobs
// (expiry/low-stock checks) and directly from other events (approval
// request, etc). Most in-repo callers use the shared sendNotification()
// helper directly (no HTTP hop) — this endpoint exists for external/manual
// invocation per the API spec.
//
// Input:  { recipient_user_id, type, message, channel, related_entity_type?, related_entity_id? }
// Proses: insert notifications row; if channel includes 'whatsapp', call
//         Meta Cloud API; update status/sent_at.

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { sendNotification } from "../_shared/notifications.ts";
import type { NotificationChannel, NotificationType } from "../_shared/types.ts";

interface SendNotificationRequest {
  recipient_user_id: string;
  type: NotificationType;
  message: string;
  channel: NotificationChannel;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: SendNotificationRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { recipient_user_id, type, message, channel } = body;

  if (!recipient_user_id || !type || !message || !channel) {
    return errorResponse("recipient_user_id, type, message, and channel are required");
  }

  try {
    const supabase = createAdminClient();
    const notification = await sendNotification(supabase, body);
    return jsonResponse(notification);
  } catch (err) {
    console.error("[send-notification] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
