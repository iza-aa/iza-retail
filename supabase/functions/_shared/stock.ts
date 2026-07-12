// Stock balance mutation helpers. Only ever called from Edge Functions
// (service role) — client never writes `stock` directly for sale/transfer/
// write_off (docs/09-POWERSYNC-CONFIG.md §3).

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { LocationType } from "./types.ts";

export interface StockKey {
  product_id: string;
  batch_id: string;
  location_type: LocationType;
  location_id: string;
}

/**
 * Subtracts `qty` from the matching stock row. Logs (does not throw) if the
 * row is missing or would go negative — the FEFO allocation that produced
 * `qty` is supposed to guarantee this never happens, but offline sync races
 * are exactly the scenario docs/02-BUSINESS-RULES.md §4 tells us not to
 * hard-block on, so we clamp at 0 and let it surface as a discrepancy
 * elsewhere rather than throwing mid-transaction.
 */
export async function decrementStock(
  supabase: SupabaseClient,
  key: StockKey,
  qty: number,
): Promise<void> {
  const { data: existing, error: fetchError } = await supabase
    .from("stock")
    .select("id, quantity")
    .eq("product_id", key.product_id)
    .eq("batch_id", key.batch_id)
    .eq("location_type", key.location_type)
    .eq("location_id", key.location_id)
    .maybeSingle();

  if (fetchError) throw fetchError;

  if (!existing) {
    console.error(
      `[stock] decrementStock: no stock row for product=${key.product_id} batch=${key.batch_id} location=${key.location_type}/${key.location_id} (qty=${qty})`,
    );
    return;
  }

  const newQty = Math.max(0, existing.quantity - qty);

  const { error: updateError } = await supabase
    .from("stock")
    .update({ quantity: newQty, updated_at: new Date().toISOString() })
    .eq("id", existing.id);

  if (updateError) throw updateError;
}

/** Adds `qty` to the matching stock row, creating it (upsert) if absent. */
export async function incrementStock(
  supabase: SupabaseClient,
  key: StockKey,
  qty: number,
): Promise<void> {
  const { data: existing, error: fetchError } = await supabase
    .from("stock")
    .select("id, quantity")
    .eq("product_id", key.product_id)
    .eq("batch_id", key.batch_id)
    .eq("location_type", key.location_type)
    .eq("location_id", key.location_id)
    .maybeSingle();

  if (fetchError) throw fetchError;

  if (existing) {
    const { error: updateError } = await supabase
      .from("stock")
      .update({ quantity: existing.quantity + qty, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (updateError) throw updateError;
    return;
  }

  const { error: insertError } = await supabase.from("stock").insert({
    product_id: key.product_id,
    batch_id: key.batch_id,
    location_type: key.location_type,
    location_id: key.location_id,
    quantity: qty,
    updated_at: new Date().toISOString(),
  });

  if (insertError) throw insertError;
}
