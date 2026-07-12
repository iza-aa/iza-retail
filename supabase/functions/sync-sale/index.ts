// POST /sync-sale
// docs/04-API-SPEC.md + docs/02-BUSINESS-RULES.md §2, §4
//
// Trigger: PowerSync backend connector, when `sales` + `sale_items` land
// from an offline client. The client NEVER writes `sales` directly to
// Supabase (docs/09-POWERSYNC-CONFIG.md §3) — this function is what
// actually inserts the sales/sale_items rows server-side, after re-running
// FEFO allocation against real server-side stock (never trust the client's
// local allocation, concurrent offline devices can both think they sold the
// last unit).
//
// Input: { sale: {id, local_id, branch_id, cashier_id, payment_method,
//                  total_amount, created_at},
//          items: [{id?, product_id, quantity, unit_price, subtotal}] }
//
// Proses:
//  1. Dedup via sale.local_id (idempotent under PowerSync retry).
//  2. Per item: /allocate-fefo against branch stock -> insert one
//     stock_movements row per batch allocation, update stock.
//  3. shortfall > 0 -> DO NOT reject (sale already happened in the real
//     world) -> flag stock_discrepancy notification to Owner instead.
//  4. One journal_entry for the whole sale: Kas/Bank vs Penjualan (at
//     sale price) + HPP vs Persediaan Toko (at cost, summed across every
//     stock_movements row just inserted).
//  5. sales.synced_at = now().

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { runFefoAllocation, getPurchasePricesByBatchId } from "../_shared/allocate.ts";
import { insertBalancedJournalEntry, journalEntryExists, CHART_OF_ACCOUNTS } from "../_shared/journal.ts";
import { decrementStock } from "../_shared/stock.ts";
import { sendNotification } from "../_shared/notifications.ts";
import { findOwnerUserIds, getLocationName, getProductName } from "../_shared/lookups.ts";
import { stockDiscrepancyMessage } from "../_shared/templates.ts";
import type { PaymentMethod } from "../_shared/types.ts";

interface SyncSaleItemInput {
  id?: string;
  product_id: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

interface SyncSaleInput {
  sale: {
    id: string;
    local_id: string;
    branch_id: string;
    cashier_id: string;
    payment_method: PaymentMethod;
    total_amount: number;
    created_at?: string;
  };
  items: SyncSaleItemInput[];
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: SyncSaleInput;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { sale, items } = body;

  if (!sale?.local_id || !sale.branch_id || !sale.cashier_id) {
    return errorResponse("sale.local_id, sale.branch_id, and sale.cashier_id are required");
  }
  if (!Array.isArray(items) || items.length === 0) {
    return errorResponse("items must be a non-empty array");
  }

  try {
    const supabase = createAdminClient();
    const result = await processSyncSale(supabase, sale, items);
    return jsonResponse(result);
  } catch (err) {
    console.error("[sync-sale] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});

async function processSyncSale(
  supabase: SupabaseClient,
  sale: SyncSaleInput["sale"],
  items: SyncSaleItemInput[],
) {
  // ---- 1. Dedup via local_id ----
  const { data: existingSale, error: findError } = await supabase
    .from("sales")
    .select("id, synced_at")
    .eq("local_id", sale.local_id)
    .maybeSingle();
  if (findError) throw findError;

  if (existingSale?.synced_at) {
    return { sale_id: existingSale.id, already_synced: true };
  }

  let saleId: string;
  if (existingSale) {
    // Row exists from a previous partial attempt but wasn't marked synced —
    // reuse it rather than inserting a duplicate.
    saleId = existingSale.id;
  } else {
    const { data: inserted, error: insertError } = await supabase
      .from("sales")
      .insert({
        id: sale.id,
        local_id: sale.local_id,
        branch_id: sale.branch_id,
        cashier_id: sale.cashier_id,
        payment_method: sale.payment_method,
        total_amount: sale.total_amount,
        created_at: sale.created_at ?? new Date().toISOString(),
      })
      .select()
      .single();
    if (insertError) throw insertError;
    saleId = inserted.id;
  }

  // Insert sale_items if not already present (retry-safe: check first).
  const { data: existingItems, error: itemsFetchError } = await supabase
    .from("sale_items")
    .select("id")
    .eq("sale_id", saleId);
  if (itemsFetchError) throw itemsFetchError;

  if (!existingItems || existingItems.length === 0) {
    const { error: itemsInsertError } = await supabase.from("sale_items").insert(
      items.map((item) => ({
        id: item.id,
        sale_id: saleId,
        product_id: item.product_id,
        quantity: item.quantity,
        unit_price: item.unit_price,
        subtotal: item.subtotal,
      })),
    );
    if (itemsInsertError) throw itemsInsertError;
  }

  // ---- 2. FEFO allocation + stock_movements, per item ----
  // Retry-safety: if stock_movements for this sale already exist (a
  // previous attempt got partway through), don't re-run allocation (that
  // would double-decrement stock) — just reuse what's there for the HPP
  // calc below. NOTE: this is all-or-nothing at the sale level, not
  // per-item — stock_movements.reference_id only points back to sales.id
  // (not sale_items.id, per docs/01-DATABASE-SCHEMA.md), so there's no
  // schema-level way to tell which individual items already got their
  // movements inserted if a previous attempt crashed mid-loop. In practice
  // PowerSync retries the whole uploadData op on failure, so a clean
  // full-sale skip/redo is the correct behavior for the documented retry
  // model (docs/09-POWERSYNC-CONFIG.md §4).
  const { data: existingMovements, error: movementsFetchError } = await supabase
    .from("stock_movements")
    .select("id, batch_id, quantity")
    .eq("reference_type", "sale")
    .eq("reference_id", saleId);
  if (movementsFetchError) throw movementsFetchError;

  let allMovements: { batch_id: string; quantity: number }[] = existingMovements ?? [];
  const discrepancies: { product_id: string; shortfall: number }[] = [];

  if (!existingMovements || existingMovements.length === 0) {
    allMovements = [];
    for (const item of items) {
      const { allocations, shortfall } = await runFefoAllocation(supabase, {
        product_id: item.product_id,
        location_type: "branch",
        location_id: sale.branch_id,
        requested_qty: item.quantity,
      });

      for (const alloc of allocations) {
        await supabase.from("stock_movements").insert({
          type: "sale",
          product_id: item.product_id,
          batch_id: alloc.batch_id,
          reference_type: "sale",
          reference_id: saleId,
          from_location_type: "branch",
          from_location_id: sale.branch_id,
          to_location_type: null,
          to_location_id: null,
          quantity: alloc.qty,
          performed_by: sale.cashier_id,
          notes: null,
        });

        await decrementStock(
          supabase,
          {
            product_id: item.product_id,
            batch_id: alloc.batch_id,
            location_type: "branch",
            location_id: sale.branch_id,
          },
          alloc.qty,
        );

        allMovements.push({ batch_id: alloc.batch_id, quantity: alloc.qty });
      }

      // docs/02-BUSINESS-RULES.md §4: never auto-reject, flag instead.
      if (shortfall > 0) {
        discrepancies.push({ product_id: item.product_id, shortfall });
      }
    }
  }

  // ---- 3. Stock discrepancy notifications (to Owner) ----
  for (const disc of discrepancies) {
    try {
      const [productName, locationName, ownerIds] = await Promise.all([
        getProductName(supabase, disc.product_id),
        getLocationName(supabase, "branch", sale.branch_id),
        findOwnerUserIds(supabase),
      ]);
      const message = stockDiscrepancyMessage({
        product_name: productName,
        location_name: locationName,
        qty: disc.shortfall,
      });
      for (const ownerId of ownerIds) {
        await sendNotification(supabase, {
          recipient_user_id: ownerId,
          type: "stock_discrepancy",
          message,
          channel: "both",
          related_entity_type: "sale",
          related_entity_id: saleId,
        });
      }
    } catch (notifyErr) {
      // Never let a notification failure block the sale from finishing.
      console.error("[sync-sale] failed to send stock_discrepancy notification:", notifyErr);
    }
  }

  // ---- 4. One journal_entry for the whole sale ----
  if (!(await journalEntryExists(supabase, "sale", saleId))) {
    const priceByBatch = await getPurchasePricesByBatchId(
      supabase,
      allMovements.map((m) => m.batch_id),
    );
    const totalHpp = allMovements.reduce(
      (sum, m) => sum + m.quantity * (priceByBatch.get(m.batch_id) ?? 0),
      0,
    );

    const cashOrBankAccount = sale.payment_method === "cash"
      ? CHART_OF_ACCOUNTS.kas
      : CHART_OF_ACCOUNTS.bank;

    await insertBalancedJournalEntry(supabase, {
      entry_date: (sale.created_at ?? new Date().toISOString()).slice(0, 10),
      reference_type: "sale",
      reference_id: saleId,
      description: `Penjualan POS — ${sale.payment_method}`,
      branch_id: sale.branch_id,
      warehouse_id: null,
      lines: [
        { account_code: cashOrBankAccount, debit: sale.total_amount },
        { account_code: CHART_OF_ACCOUNTS.penjualan, credit: sale.total_amount },
        { account_code: CHART_OF_ACCOUNTS.hpp, debit: totalHpp },
        { account_code: CHART_OF_ACCOUNTS.persediaanToko, credit: totalHpp },
      ],
    });
  }

  // ---- 5. Mark synced ----
  await supabase
    .from("sales")
    .update({ synced_at: new Date().toISOString() })
    .eq("id", saleId);

  return {
    sale_id: saleId,
    already_synced: false,
    discrepancies,
  };
}
