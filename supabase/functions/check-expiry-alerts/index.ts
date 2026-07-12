// Cron: check-expiry-alerts
// docs/04-API-SPEC.md §2 — "Harian, pagi". See ./README.md for the
// pg_cron / scheduled-function wiring note.
//
// Scans `batches` (with quantity > 0 somewhere in `stock`) approaching
// `expiry_date` at the configurable H-N thresholds
// (app_settings.expiry_alert_days_before, e.g. "14,7"), and notifies the
// Kepala Gudang/Cabang of each location still holding that batch.
// Throttled to max 1 notification per (type, batch, recipient) per 24h.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { getAppSetting, parseIntList } from "../_shared/app-settings.ts";
import { findApproverUserId, getLocationName, getProductName } from "../_shared/lookups.ts";
import { sendNotification } from "../_shared/notifications.ts";
import { wasNotifiedRecently } from "../_shared/throttle.ts";
import { expiryAlertMessage } from "../_shared/templates.ts";
import { APP_SETTING_KEYS, type LocationType } from "../_shared/types.ts";

function dateInNDays(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function runExpiryAlertCheck(supabase: SupabaseClient) {
  const rawThresholds = await getAppSetting(supabase, APP_SETTING_KEYS.expiryAlertDaysBefore);
  const thresholds = parseIntList(rawThresholds, [14, 7]);

  const targetDateByThreshold = new Map<string, number>(
    thresholds.map((days) => [dateInNDays(days), days]),
  );
  const targetDates = [...targetDateByThreshold.keys()];

  const { data: batches, error: batchError } = await supabase
    .from("batches")
    .select("id, product_id, batch_code, expiry_date")
    .in("expiry_date", targetDates);
  if (batchError) throw batchError;

  if (!batches || batches.length === 0) {
    return { checked_dates: targetDates, alerts_sent: 0 };
  }

  const batchIds = batches.map((b) => b.id);
  const { data: stockRows, error: stockError } = await supabase
    .from("stock")
    .select("product_id, batch_id, location_type, location_id, quantity")
    .in("batch_id", batchIds)
    .gt("quantity", 0);
  if (stockError) throw stockError;

  const batchById = new Map<
    string,
    { id: string; product_id: string; batch_code: string; expiry_date: string }
  >(batches.map((b: any) => [b.id, b]));
  let alertsSent = 0;

  for (const stockRow of stockRows ?? []) {
    const batch = batchById.get(stockRow.batch_id);
    if (!batch) continue;

    const locationType = stockRow.location_type as LocationType;
    const locationId = stockRow.location_id as string;

    const recipientId = await findApproverUserId(supabase, locationType, locationId);
    if (!recipientId) continue;

    const alreadyNotified = await wasNotifiedRecently(supabase, {
      type: "expiry_alert",
      related_entity_id: batch.id,
      recipient_user_id: recipientId,
    });
    if (alreadyNotified) continue;

    const [productName, locationName] = await Promise.all([
      getProductName(supabase, batch.product_id),
      getLocationName(supabase, locationType, locationId),
    ]);

    const daysLeft = targetDateByThreshold.get(batch.expiry_date) ?? 0;

    await sendNotification(supabase, {
      recipient_user_id: recipientId,
      type: "expiry_alert",
      message: expiryAlertMessage({
        product_name: productName,
        batch_code: batch.batch_code,
        expiry_date: batch.expiry_date,
        days_left: daysLeft,
        location_name: locationName,
      }),
      channel: "both",
      related_entity_type: "batch",
      related_entity_id: batch.id,
    });
    alertsSent++;
  }

  return { checked_dates: targetDates, alerts_sent: alertsSent };
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const supabase = createAdminClient();
    const result = await runExpiryAlertCheck(supabase);
    return jsonResponse(result);
  } catch (err) {
    console.error("[check-expiry-alerts] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
