// POST /respond-approval
// docs/04-API-SPEC.md
//
// Input: { entity_id, type: 'transfer'|'write_off', decision: 'approve'|'reject', approved_by }
//
// Reject: update status='rejected' + approved_by/approved_at, notify the
//         original reporter/requester. No stock_movements inserted.
// Approve:
//   transfer  — re-run FEFO for requested_qty at from_location (final
//               allocation, may differ from the picking preview if stock
//               changed in the meantime) → one stock_movements row per
//               batch → update stock at both ends → one journal_entry.
//   write_off — one stock_movements row (batch_id already fixed on the
//               write_offs row, no FEFO) → decrement stock → one journal_entry.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { runFefoAllocation, getPurchasePricesByBatchId } from "../_shared/allocate.ts";
import { insertBalancedJournalEntry, journalEntryExists, CHART_OF_ACCOUNTS } from "../_shared/journal.ts";
import { decrementStock, incrementStock } from "../_shared/stock.ts";
import { sendNotification } from "../_shared/notifications.ts";
import { getLocationName, getProductName } from "../_shared/lookups.ts";
import { transferDecidedMessage, writeOffDecidedMessage } from "../_shared/templates.ts";

interface RespondApprovalRequest {
  entity_id: string;
  type: "transfer" | "write_off";
  decision: "approve" | "reject";
  approved_by: string;
}

async function handleReject(
  supabase: SupabaseClient,
  type: "transfer" | "write_off",
  entityId: string,
  approvedBy: string,
) {
  const table = type === "transfer" ? "transfers" : "write_offs";
  const now = new Date().toISOString();

  const { data: entity, error } = await supabase
    .from(table)
    .update({ status: "rejected", approved_by: approvedBy, approved_at: now })
    .eq("id", entityId)
    .select()
    .single();
  if (error) throw error;

  const productName = await getProductName(supabase, entity.product_id);

  if (type === "transfer") {
    const [fromName, toName] = await Promise.all([
      getLocationName(supabase, entity.from_location_type, entity.from_location_id),
      getLocationName(supabase, entity.to_location_type, entity.to_location_id),
    ]);
    await sendNotification(supabase, {
      recipient_user_id: entity.requested_by,
      type: "transfer_decided",
      message: transferDecidedMessage({
        product_name: productName,
        qty: entity.requested_qty,
        from_location: fromName,
        to_location: toName,
        decision: "rejected",
      }),
      channel: "in_app",
      related_entity_type: "transfer",
      related_entity_id: entity.id,
    });
  } else {
    const locationName = await getLocationName(supabase, entity.location_type, entity.location_id);
    await sendNotification(supabase, {
      recipient_user_id: entity.reported_by,
      type: "write_off_decided",
      message: writeOffDecidedMessage({
        product_name: productName,
        qty: entity.quantity,
        location_name: locationName,
        decision: "rejected",
      }),
      channel: "in_app",
      related_entity_type: "write_off",
      related_entity_id: entity.id,
    });
  }

  return { status: "rejected", entity_id: entity.id };
}

async function handleApproveTransfer(supabase: SupabaseClient, entityId: string, approvedBy: string) {
  const now = new Date().toISOString();

  const { data: transfer, error } = await supabase
    .from("transfers")
    .select("*")
    .eq("id", entityId)
    .single();
  if (error) throw error;

  if (transfer.status !== "pending_approval") {
    // Already processed (retry) — return idempotently.
    return { status: transfer.status, entity_id: transfer.id, already_processed: true };
  }

  // Final FEFO allocation — re-run now, not trusting the picking preview.
  const { allocations, shortfall } = await runFefoAllocation(supabase, {
    product_id: transfer.product_id,
    location_type: transfer.from_location_type,
    location_id: transfer.from_location_id,
    requested_qty: transfer.requested_qty,
  });

  if (allocations.length === 0) {
    return errorResponse(
      "No stock available at source location to fulfill this transfer — cannot approve.",
      409,
    );
  }

  await supabase
    .from("transfers")
    .update({ status: "approved", approved_by: approvedBy, approved_at: now })
    .eq("id", transfer.id);

  const priceByBatch = await getPurchasePricesByBatchId(
    supabase,
    allocations.map((a) => a.batch_id),
  );

  let totalValue = 0;
  for (const alloc of allocations) {
    const price = priceByBatch.get(alloc.batch_id) ?? 0;
    totalValue += alloc.qty * price;

    await supabase.from("stock_movements").insert({
      type: "transfer",
      product_id: transfer.product_id,
      batch_id: alloc.batch_id,
      reference_type: "transfer",
      reference_id: transfer.id,
      from_location_type: transfer.from_location_type,
      from_location_id: transfer.from_location_id,
      to_location_type: transfer.to_location_type,
      to_location_id: transfer.to_location_id,
      quantity: alloc.qty,
      performed_by: approvedBy,
      notes: shortfall > 0 ? `Partial fulfillment — shortfall ${shortfall}` : null,
    });

    await decrementStock(
      supabase,
      {
        product_id: transfer.product_id,
        batch_id: alloc.batch_id,
        location_type: transfer.from_location_type,
        location_id: transfer.from_location_id,
      },
      alloc.qty,
    );
    await incrementStock(
      supabase,
      {
        product_id: transfer.product_id,
        batch_id: alloc.batch_id,
        location_type: transfer.to_location_type,
        location_id: transfer.to_location_id,
      },
      alloc.qty,
    );
  }

  if (!(await journalEntryExists(supabase, "transfer", transfer.id))) {
    // docs/02-BUSINESS-RULES.md §2:
    //  Transfer gudang -> toko:        Debit 1110 / Credit 1100
    //  Transfer gudang -> gudang lain: Debit 1100(tujuan) / Credit 1100(asal)
    const lines = transfer.to_location_type === "branch"
      ? [
        { account_code: CHART_OF_ACCOUNTS.persediaanToko, debit: totalValue },
        { account_code: CHART_OF_ACCOUNTS.persediaanGudang, credit: totalValue },
      ]
      : [
        { account_code: CHART_OF_ACCOUNTS.persediaanGudang, debit: totalValue }, // tujuan
        { account_code: CHART_OF_ACCOUNTS.persediaanGudang, credit: totalValue }, // asal
      ];

    await insertBalancedJournalEntry(supabase, {
      entry_date: now.slice(0, 10),
      reference_type: "transfer",
      reference_id: transfer.id,
      description: `Transfer produk — ${transfer.from_location_type}/${transfer.from_location_id} → ${transfer.to_location_type}/${transfer.to_location_id}`,
      // Source warehouse is unambiguous; branch_id only set when the
      // destination is a branch (journal_entries has single branch_id/
      // warehouse_id columns, not separate from/to columns).
      warehouse_id: transfer.from_location_type === "warehouse" ? transfer.from_location_id : null,
      branch_id: transfer.to_location_type === "branch" ? transfer.to_location_id : null,
      lines,
    });
  }

  return { status: "approved", entity_id: transfer.id, allocations, shortfall };
}

async function handleApproveWriteOff(supabase: SupabaseClient, entityId: string, approvedBy: string) {
  const now = new Date().toISOString();

  const { data: writeOff, error } = await supabase
    .from("write_offs")
    .select("*")
    .eq("id", entityId)
    .single();
  if (error) throw error;

  if (writeOff.status !== "pending_approval") {
    return { status: writeOff.status, entity_id: writeOff.id, already_processed: true };
  }

  await supabase
    .from("write_offs")
    .update({ status: "approved", approved_by: approvedBy, approved_at: now })
    .eq("id", writeOff.id);

  await supabase.from("stock_movements").insert({
    type: "write_off",
    product_id: writeOff.product_id,
    batch_id: writeOff.batch_id,
    reference_type: "write_off",
    reference_id: writeOff.id,
    from_location_type: writeOff.location_type,
    from_location_id: writeOff.location_id,
    to_location_type: null,
    to_location_id: null,
    quantity: writeOff.quantity,
    performed_by: approvedBy,
    notes: `Write-off: ${writeOff.reason}`,
  });

  await decrementStock(
    supabase,
    {
      product_id: writeOff.product_id,
      batch_id: writeOff.batch_id,
      location_type: writeOff.location_type,
      location_id: writeOff.location_id,
    },
    writeOff.quantity,
  );

  if (!(await journalEntryExists(supabase, "write_off", writeOff.id))) {
    // docs/02-BUSINESS-RULES.md §2: Debit 5100 Beban Susut / Credit 1100 or 1110
    const creditAccount = writeOff.location_type === "warehouse"
      ? CHART_OF_ACCOUNTS.persediaanGudang
      : CHART_OF_ACCOUNTS.persediaanToko;

    await insertBalancedJournalEntry(supabase, {
      entry_date: now.slice(0, 10),
      reference_type: "write_off",
      reference_id: writeOff.id,
      description: `Write-off (${writeOff.reason}) — ${writeOff.location_type}/${writeOff.location_id}`,
      warehouse_id: writeOff.location_type === "warehouse" ? writeOff.location_id : null,
      branch_id: writeOff.location_type === "branch" ? writeOff.location_id : null,
      lines: [
        { account_code: CHART_OF_ACCOUNTS.bebanSusut, debit: writeOff.estimated_loss_value },
        { account_code: creditAccount, credit: writeOff.estimated_loss_value },
      ],
    });
  }

  return { status: "approved", entity_id: writeOff.id };
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: RespondApprovalRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { entity_id, type, decision, approved_by } = body;

  if (type !== "transfer" && type !== "write_off") {
    return errorResponse("type must be 'transfer' or 'write_off'");
  }
  if (decision !== "approve" && decision !== "reject") {
    return errorResponse("decision must be 'approve' or 'reject'");
  }
  if (!entity_id || !approved_by) {
    return errorResponse("entity_id and approved_by are required");
  }

  try {
    const supabase = createAdminClient();

    if (decision === "reject") {
      const result = await handleReject(supabase, type, entity_id, approved_by);
      return jsonResponse(result);
    }

    const result = type === "transfer"
      ? await handleApproveTransfer(supabase, entity_id, approved_by)
      : await handleApproveWriteOff(supabase, entity_id, approved_by);

    if (result instanceof Response) return result;
    return jsonResponse(result);
  } catch (err) {
    console.error("[respond-approval] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
