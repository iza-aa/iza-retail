// POST /submit-stock-opname
// docs/05-UI-FLOWS.md §3 "Stok Opname" — the client (app/warehouse/stock-opname/page.tsx)
// only ever computes+displays qty fisik vs qty sistem; per 0002_rls.sql
// stock_movements has no client INSERT policy for type='adjustment', so the
// actual correction has to happen here under the service-role key, mirroring
// how /respond-approval handles transfer/write-off.
//
// Financial treatment: a shortage (qty fisik < qty sistem) is inventory
// shrinkage — journaled exactly like a write-off (debit Beban Susut, credit
// Persediaan) since it's the same economic event. A surplus (qty fisik > qty
// sistem) is intentionally NOT journaled: the chart of accounts
// (supabase/functions/_shared/journal.ts) has no "inventory gain" account,
// and inventing one is exactly the kind of un-briefed accounting decision
// docs/08-OPEN-DECISIONS.md tells us not to make. The stock table and the
// stock_movements audit trail are still corrected either way — only the
// journal entry is skipped for surpluses.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { insertBalancedJournalEntry, CHART_OF_ACCOUNTS } from "../_shared/journal.ts";
import { decrementStock, incrementStock } from "../_shared/stock.ts";
import { getPurchasePricesByBatchId } from "../_shared/allocate.ts";
import type { LocationType } from "../_shared/types.ts";

interface OpnameAdjustmentInput {
  product_id: string;
  batch_id: string;
  qty_sistem: number;
  qty_fisik: number;
}

interface SubmitStockOpnameRequest {
  location_type: LocationType;
  location_id: string;
  performed_by: string;
  adjustments: OpnameAdjustmentInput[];
  notes?: string;
}

async function assertCanOpname(
  supabase: SupabaseClient,
  performedBy: string,
  locationType: LocationType,
  locationId: string,
): Promise<string | null> {
  const { data: user, error } = await supabase
    .from("users")
    .select("role, branch_id, warehouse_id")
    .eq("id", performedBy)
    .single();
  if (error) throw error;
  if (!user) return "User not found";

  if (user.role === "owner") return null;
  if (locationType === "warehouse" && (user.role === "kepala_gudang" || user.role === "staf_gudang")) {
    return user.warehouse_id === locationId ? null : "Location does not match your warehouse";
  }
  if (locationType === "branch" && user.role === "kepala_cabang") {
    return user.branch_id === locationId ? null : "Location does not match your branch";
  }
  return "Not authorized to submit stock opname for this location";
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: SubmitStockOpnameRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { location_type, location_id, performed_by, adjustments, notes } = body;

  if (location_type !== "warehouse" && location_type !== "branch") {
    return errorResponse("location_type must be 'warehouse' or 'branch'");
  }
  if (!location_id || !performed_by) {
    return errorResponse("location_id and performed_by are required");
  }
  if (!Array.isArray(adjustments)) {
    return errorResponse("adjustments must be an array");
  }

  const diffs = adjustments.filter((a) => Number(a.qty_fisik) !== Number(a.qty_sistem));
  if (diffs.length === 0) {
    return jsonResponse({ status: "no_changes" });
  }

  try {
    const supabase = createAdminClient();

    const authError = await assertCanOpname(supabase, performed_by, location_type, location_id);
    if (authError) return errorResponse(authError, 403);

    const { data: opname, error: opnameError } = await supabase
      .from("stock_opnames")
      .insert({
        location_type,
        location_id,
        performed_by,
        notes: notes ?? null,
      })
      .select()
      .single();
    if (opnameError) throw opnameError;

    const shortages = diffs.filter((a) => Number(a.qty_fisik) < Number(a.qty_sistem));
    const priceByBatch = await getPurchasePricesByBatchId(supabase, shortages.map((a) => a.batch_id));

    let totalShortageValue = 0;

    for (const a of diffs) {
      const diff = Number(a.qty_fisik) - Number(a.qty_sistem);
      const qty = Math.abs(diff);

      await supabase.from("stock_movements").insert({
        type: "adjustment",
        product_id: a.product_id,
        batch_id: a.batch_id,
        reference_type: null,
        reference_id: null,
        from_location_type: diff < 0 ? location_type : null,
        from_location_id: diff < 0 ? location_id : null,
        to_location_type: diff > 0 ? location_type : null,
        to_location_id: diff > 0 ? location_id : null,
        quantity: qty,
        performed_by,
        notes: `Stok opname ${opname.id}`,
      });

      const key = { product_id: a.product_id, batch_id: a.batch_id, location_type, location_id };
      if (diff > 0) {
        await incrementStock(supabase, key, qty);
      } else {
        await decrementStock(supabase, key, qty);
        totalShortageValue += qty * (priceByBatch.get(a.batch_id) ?? 0);
      }
    }

    let journalEntryId: string | null = null;
    if (totalShortageValue > 0) {
      const creditAccount = location_type === "warehouse"
        ? CHART_OF_ACCOUNTS.persediaanGudang
        : CHART_OF_ACCOUNTS.persediaanToko;

      const entry = await insertBalancedJournalEntry(supabase, {
        entry_date: new Date().toISOString().slice(0, 10),
        reference_type: "stock_opname",
        reference_id: opname.id,
        description: `Stok opname — selisih kurang (${location_type}/${location_id})`,
        warehouse_id: location_type === "warehouse" ? location_id : null,
        branch_id: location_type === "branch" ? location_id : null,
        lines: [
          { account_code: CHART_OF_ACCOUNTS.bebanSusut, debit: totalShortageValue },
          { account_code: creditAccount, credit: totalShortageValue },
        ],
      });
      journalEntryId = entry.id;
    }

    return jsonResponse({
      status: "recorded",
      opname_id: opname.id,
      adjusted_rows: diffs.length,
      total_shortage_value: totalShortageValue,
      journal_entry_id: journalEntryId,
    });
  } catch (err) {
    console.error("[submit-stock-opname] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
