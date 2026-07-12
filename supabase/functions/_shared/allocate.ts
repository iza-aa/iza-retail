// Shared query + FEFO-run helper, used both by the public `/allocate-fefo`
// HTTP endpoint (preview) and internally (inlined, no HTTP hop) by
// `/sync-sale` and `/respond-approval` for authoritative final allocation.
//
// docs/02-BUSINESS-RULES.md §3:
//   batches = SELECT batch_id, quantity FROM stock JOIN batches ...
//             WHERE product_id/location_type/location_id match AND quantity > 0
//             ORDER BY batches.expiry_date ASC

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { allocateFefo, type FefoCandidateBatch, type FefoResult } from "./fefo.ts";
import type { LocationType } from "./types.ts";

export interface RunFefoAllocationParams {
  product_id: string;
  location_type: LocationType;
  location_id: string;
  requested_qty: number;
}

export async function runFefoAllocation(
  supabase: SupabaseClient,
  params: RunFefoAllocationParams,
): Promise<FefoResult> {
  const { product_id, location_type, location_id, requested_qty } = params;

  const { data: stockRows, error: stockError } = await supabase
    .from("stock")
    .select("batch_id, quantity")
    .eq("product_id", product_id)
    .eq("location_type", location_type)
    .eq("location_id", location_id)
    .gt("quantity", 0);

  if (stockError) throw stockError;

  if (!stockRows || stockRows.length === 0) {
    return { allocations: [], shortfall: Math.max(requested_qty, 0) };
  }

  const batchIds = [...new Set(stockRows.map((r: { batch_id: string }) => r.batch_id))];

  const { data: batchRows, error: batchError } = await supabase
    .from("batches")
    .select("id, expiry_date")
    .in("id", batchIds);

  if (batchError) throw batchError;

  const expiryByBatch = new Map<string, string>();
  for (const b of (batchRows ?? []) as { id: string; expiry_date: string }[]) {
    expiryByBatch.set(b.id, b.expiry_date);
  }

  const candidates: FefoCandidateBatch[] = (
    stockRows as { batch_id: string; quantity: number }[]
  ).map((r) => ({
    batch_id: r.batch_id,
    quantity: r.quantity,
    // Defensive fallback if a batch row is somehow missing — push it to the
    // back of the allocation order rather than crash.
    expiry_date: expiryByBatch.get(r.batch_id) ?? "9999-12-31",
  }));

  return allocateFefo(candidates, requested_qty);
}

/** Fetch `purchase_price` for a set of batch ids, e.g. to compute HPP. */
export async function getPurchasePricesByBatchId(
  supabase: SupabaseClient,
  batchIds: string[],
): Promise<Map<string, number>> {
  const uniqueIds = [...new Set(batchIds)];
  const priceByBatch = new Map<string, number>();
  if (uniqueIds.length === 0) return priceByBatch;

  const { data, error } = await supabase
    .from("batches")
    .select("id, purchase_price")
    .in("id", uniqueIds);

  if (error) throw error;

  for (const row of (data ?? []) as { id: string; purchase_price: number }[]) {
    priceByBatch.set(row.id, Number(row.purchase_price));
  }

  return priceByBatch;
}
