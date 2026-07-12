// Cron: check-low-stock
// docs/04-API-SPEC.md §2 — "Harian". See ./README.md for the pg_cron /
// scheduled-function wiring note.
//
// Scans `stock`, aggregated per (product_id, location_type, location_id),
// against `app_settings.low_stock_threshold_default` (there is no
// per-product threshold field in the current schema — see judgment-call
// note in the top-level summary), and notifies the Kepala Gudang/Cabang of
// each location under threshold. Throttled to max 1 notification per
// (type, product, recipient) per 24h.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { getAppSetting, parseNumber } from "../_shared/app-settings.ts";
import { findApproverUserId, getLocationName, getProductName } from "../_shared/lookups.ts";
import { sendNotification } from "../_shared/notifications.ts";
import { wasNotifiedRecently } from "../_shared/throttle.ts";
import { lowStockMessage } from "../_shared/templates.ts";
import { APP_SETTING_KEYS, type LocationType } from "../_shared/types.ts";

async function runLowStockCheck(supabase: SupabaseClient) {
  const rawThreshold = await getAppSetting(supabase, APP_SETTING_KEYS.lowStockThresholdDefault);
  const threshold = parseNumber(rawThreshold, 10);

  const { data: stockRows, error } = await supabase
    .from("stock")
    .select("product_id, location_type, location_id, quantity");
  if (error) throw error;

  // Aggregate quantity per (product, location) — no per-product/location
  // aggregate query available without an RPC, so group in memory.
  const totals = new Map<string, { product_id: string; location_type: LocationType; location_id: string; quantity: number }>();
  for (const row of stockRows ?? []) {
    const key = `${row.product_id}|${row.location_type}|${row.location_id}`;
    const existing = totals.get(key);
    if (existing) {
      existing.quantity += row.quantity;
    } else {
      totals.set(key, {
        product_id: row.product_id,
        location_type: row.location_type as LocationType,
        location_id: row.location_id,
        quantity: row.quantity,
      });
    }
  }

  let alertsSent = 0;

  for (const group of totals.values()) {
    if (group.quantity >= threshold) continue;

    const recipientId = await findApproverUserId(supabase, group.location_type, group.location_id);
    if (!recipientId) continue;

    const alreadyNotified = await wasNotifiedRecently(supabase, {
      type: "low_stock",
      related_entity_id: group.product_id,
      recipient_user_id: recipientId,
    });
    if (alreadyNotified) continue;

    const [productName, locationName] = await Promise.all([
      getProductName(supabase, group.product_id),
      getLocationName(supabase, group.location_type, group.location_id),
    ]);

    await sendNotification(supabase, {
      recipient_user_id: recipientId,
      type: "low_stock",
      message: lowStockMessage({
        product_name: productName,
        location_name: locationName,
        qty: group.quantity,
      }),
      channel: "both",
      related_entity_type: "product",
      related_entity_id: group.product_id,
    });
    alertsSent++;
  }

  return { threshold, groups_checked: totals.size, alerts_sent: alertsSent };
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const supabase = createAdminClient();
    const result = await runLowStockCheck(supabase);
    return jsonResponse(result);
  } catch (err) {
    console.error("[check-low-stock] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
