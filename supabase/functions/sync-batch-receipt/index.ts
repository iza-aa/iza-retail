// POST /sync-batch-receipt
// docs/04-API-SPEC.md + docs/02-BUSINESS-RULES.md §1
//
// Trigger: called by the PowerSync backend connector right after it applies
// a client-authored `batches` row (goods receipt is offline-first — the
// batch, its stock_movements(type=receipt), and the stock increment are all
// applied directly by the connector, since receipt is purely additive and
// safe from client offline writes). This function only does the two things
// that are NOT safe to trust from the client:
//   1. Detect + correct a (warehouse_id, batch_code) collision (two offline
//      devices at the same warehouse independently picked the same
//      human-readable batch_code the same day).
//   2. Generate the goods-receipt journal entry (Debit 1100, Credit 2000).
//
// Input: the batches row that just landed
//   { id, product_id, received_at_warehouse_id, batch_code, purchase_price,
//     received_qty, expiry_date, received_by, created_at, ... }
//
// Output: no response is consumed by the UI (async background step) — a
// corrected batch_code (if any) reaches the client via normal PowerSync
// sync-down.

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { insertBalancedJournalEntry, journalEntryExists, CHART_OF_ACCOUNTS } from "../_shared/journal.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

interface BatchReceiptInput {
  id: string;
  product_id: string;
  received_at_warehouse_id: string;
  batch_code: string;
  purchase_price: number;
  received_qty: number;
  expiry_date: string;
  received_by?: string;
  created_at?: string;
}

const SUFFIXES = ["b", "c", "d", "e", "f", "g", "h", "i", "j", "k"];

/**
 * Resolves a (warehouse_id, batch_code) collision by appending the next
 * free suffix (-b, -c, ...) to the row that "just landed" (this function is
 * only invoked for the newly-synced row, so it is by definition treated as
 * the later arrival relative to whatever is already stored).
 * Returns the final batch_code (unchanged if there was no conflict).
 */
async function resolveBatchCodeConflict(
  supabase: SupabaseClient,
  batch: BatchReceiptInput,
): Promise<string> {
  const baseCode = batch.batch_code;
  let candidate = baseCode;
  let suffixIndex = 0;

  while (true) {
    const { data: conflicts, error } = await supabase
      .from("batches")
      .select("id")
      .eq("received_at_warehouse_id", batch.received_at_warehouse_id)
      .eq("batch_code", candidate)
      .neq("id", batch.id);

    if (error) throw error;
    if (!conflicts || conflicts.length === 0) break;

    if (suffixIndex >= SUFFIXES.length) {
      throw new Error(
        `sync-batch-receipt: exhausted batch_code suffixes for ${batch.received_at_warehouse_id}/${baseCode}`,
      );
    }
    candidate = `${baseCode}-${SUFFIXES[suffixIndex]}`;
    suffixIndex++;
  }

  if (candidate !== baseCode) {
    const { error: updateError } = await supabase
      .from("batches")
      .update({ batch_code: candidate })
      .eq("id", batch.id);
    if (updateError) throw updateError;
  }

  return candidate;
}

async function processBatchReceipt(supabase: SupabaseClient, batch: BatchReceiptInput) {
  const finalBatchCode = await resolveBatchCodeConflict(supabase, batch);

  // Idempotency: retries (network blips) must not double-post the journal.
  const alreadyJournaled = await journalEntryExists(supabase, "receipt", batch.id);
  if (!alreadyJournaled) {
    const value = Number(batch.received_qty) * Number(batch.purchase_price);
    await insertBalancedJournalEntry(supabase, {
      entry_date: (batch.created_at ?? new Date().toISOString()).slice(0, 10),
      reference_type: "receipt",
      reference_id: batch.id,
      description: `Penerimaan barang — batch ${finalBatchCode}`,
      warehouse_id: batch.received_at_warehouse_id,
      branch_id: null,
      lines: [
        { account_code: CHART_OF_ACCOUNTS.persediaanGudang, debit: value },
        { account_code: CHART_OF_ACCOUNTS.utangUsaha, credit: value },
      ],
    });
  }

  return { batch_code: finalBatchCode, corrected: finalBatchCode !== batch.batch_code };
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let batch: BatchReceiptInput;
  try {
    const body = await req.json();
    // Tolerate a {record: {...}} wrapper in case the caller uses a
    // webhook-style envelope.
    batch = body.record ?? body;
  } catch {
    return errorResponse("Invalid JSON body");
  }

  if (!batch.id || !batch.received_at_warehouse_id || !batch.batch_code) {
    return errorResponse("id, received_at_warehouse_id, and batch_code are required");
  }

  try {
    const supabase = createAdminClient();
    const result = await processBatchReceipt(supabase, batch);
    return jsonResponse(result);
  } catch (err) {
    console.error("[sync-batch-receipt] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
