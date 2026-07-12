// POST /request-approval
// docs/04-API-SPEC.md
//
// Thin HTTP wrapper around _shared/approval.ts's requestApproval(). Called
// directly by the PowerSync connector for write_offs (see
// docs/09-POWERSYNC-CONFIG.md §3: "CALL edge_function('/request-approval',
// {type:'write_off', ...})"), and available for any other caller that needs
// to (re)trigger an approval notification (e.g. a manual reminder).
//
// Input:  { type: 'transfer'|'write_off', entity_id, requested_by }
// Proses: determine approver by role & location (§5 di 02-BUSINESS-RULES.md),
//         insert notifications row, dispatch WhatsApp.

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { requestApproval } from "../_shared/approval.ts";

interface RequestApprovalRequest {
  type: "transfer" | "write_off";
  entity_id: string;
  requested_by: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: RequestApprovalRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { type, entity_id, requested_by } = body;

  if (type !== "transfer" && type !== "write_off") {
    return errorResponse("type must be 'transfer' or 'write_off'");
  }
  if (!entity_id || !requested_by) {
    return errorResponse("entity_id and requested_by are required");
  }

  try {
    const supabase = createAdminClient();
    const result = await requestApproval(supabase, { type, entity_id, requested_by });
    return jsonResponse(result);
  } catch (err) {
    console.error("[request-approval] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
