// POST /submit-transfer
// docs/04-API-SPEC.md
//
// Trigger: staf gudang submits a transfer after confirming the FEFO picking
// recommendation (preview only, from /allocate-fefo — no stock movement
// happens yet).
//
// Input:  { product_id, from_location_type, from_location_id,
//            to_location_type, to_location_id, requested_qty, requested_by }
// Proses: insert `transfers` (status=pending_approval), then call
//         /request-approval (type='transfer', entity_id=transfers.id).
// Output: { transfer_id }

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { requestApproval } from "../_shared/approval.ts";
import type { LocationType } from "../_shared/types.ts";

interface SubmitTransferRequest {
  product_id: string;
  from_location_type: LocationType;
  from_location_id: string;
  to_location_type: LocationType;
  to_location_id: string;
  requested_qty: number;
  requested_by: string;
  notes?: string | null;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: SubmitTransferRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const {
    product_id,
    from_location_type,
    from_location_id,
    to_location_type,
    to_location_id,
    requested_qty,
    requested_by,
    notes,
  } = body;

  if (
    !product_id ||
    !from_location_type ||
    !from_location_id ||
    !to_location_type ||
    !to_location_id ||
    !requested_by
  ) {
    return errorResponse(
      "product_id, from_location_type, from_location_id, to_location_type, to_location_id, requested_by are required",
    );
  }
  if (!Number.isInteger(requested_qty) || requested_qty <= 0) {
    return errorResponse("requested_qty must be a positive integer");
  }
  // docs/13-VALIDATION-RULES.md: "Tidak boleh sama (tidak transfer ke lokasi sendiri)"
  if (from_location_type === to_location_type && from_location_id === to_location_id) {
    return errorResponse("from_location and to_location must not be the same location");
  }

  try {
    const supabase = createAdminClient();

    const { data: transfer, error } = await supabase
      .from("transfers")
      .insert({
        product_id,
        from_location_type,
        from_location_id,
        to_location_type,
        to_location_id,
        requested_qty,
        requested_by,
        status: "pending_approval",
        notes: notes ?? null,
      })
      .select()
      .single();

    if (error) throw error;

    // "lalu panggil /request-approval" — inlined (shared helper), no HTTP hop.
    await requestApproval(supabase, {
      type: "transfer",
      entity_id: transfer.id,
      requested_by,
    });

    return jsonResponse({ transfer_id: transfer.id });
  } catch (err) {
    console.error("[submit-transfer] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
