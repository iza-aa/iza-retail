// POST /allocate-fefo
// docs/04-API-SPEC.md — used for (a) transfer picking preview, (b) sale item
// allocation during /sync-sale (called inline there, not over HTTP — see
// _shared/allocate.ts).
//
// Input:  { product_id, location_type, location_id, requested_qty }
// Output: { allocations: [{batch_id, qty}], shortfall }
//
// Never rejects on shortfall — the caller decides what to do with it
// (docs/02-BUSINESS-RULES.md §4).

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { runFefoAllocation } from "../_shared/allocate.ts";
import { corsHeaders, errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import type { LocationType } from "../_shared/types.ts";

interface AllocateFefoRequest {
  product_id: string;
  location_type: LocationType;
  location_id: string;
  requested_qty: number;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: AllocateFefoRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { product_id, location_type, location_id, requested_qty } = body;

  if (!product_id || !location_type || !location_id) {
    return errorResponse("product_id, location_type, and location_id are required");
  }
  if (location_type !== "warehouse" && location_type !== "branch") {
    return errorResponse("location_type must be 'warehouse' or 'branch'");
  }
  if (!Number.isFinite(requested_qty) || requested_qty <= 0) {
    return errorResponse("requested_qty must be a positive number");
  }

  try {
    const supabase = createAdminClient();
    const result = await runFefoAllocation(supabase, {
      product_id,
      location_type,
      location_id,
      requested_qty,
    });
    return jsonResponse(result, { headers: corsHeaders });
  } catch (err) {
    console.error("[allocate-fefo] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
