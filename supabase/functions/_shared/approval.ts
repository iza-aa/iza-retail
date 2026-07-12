// Shared "request approval" logic — docs/04-API-SPEC.md `/request-approval`.
// Inlined so `/submit-transfer` can call it directly (per spec: "insert row
// transfers ... lalu panggil /request-approval") without an HTTP round trip;
// `supabase/functions/request-approval/index.ts` is the thin HTTP wrapper
// for the PowerSync connector's separate write_offs call path
// (docs/09-POWERSYNC-CONFIG.md §3).

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { findApproverUserId, getLocationName, getProductName, getUserName } from "./lookups.ts";
import { sendNotification } from "./notifications.ts";
import { transferApprovalMessage, writeOffApprovalMessage } from "./templates.ts";

export interface RequestApprovalInput {
  type: "transfer" | "write_off";
  entity_id: string;
  requested_by: string;
}

export async function requestApproval(
  supabase: SupabaseClient,
  input: RequestApprovalInput,
): Promise<{ notified: boolean; approver_user_id: string | null }> {
  if (input.type === "transfer") {
    const { data: transfer, error } = await supabase
      .from("transfers")
      .select(
        "id, product_id, from_location_type, from_location_id, to_location_type, to_location_id, requested_qty, requested_by",
      )
      .eq("id", input.entity_id)
      .single();
    if (error) throw error;

    // Approver: Kepala Gudang of the source location. Transfers originate
    // from warehouses per docs/02-BUSINESS-RULES.md §5 ("Approver: Kepala
    // Gudang dari gudang asal"); if from_location_type is ever 'branch'
    // (not expected by the current flow) we still resolve by role/location
    // rather than hardcoding warehouse — see findApproverUserId.
    const approverId = await findApproverUserId(
      supabase,
      transfer.from_location_type,
      transfer.from_location_id,
    );

    if (!approverId) {
      console.error(
        `[request-approval] No approver found for transfer ${transfer.id} (from ${transfer.from_location_type}/${transfer.from_location_id})`,
      );
      return { notified: false, approver_user_id: null };
    }

    const [productName, fromName, toName, requesterName] = await Promise.all([
      getProductName(supabase, transfer.product_id),
      getLocationName(supabase, transfer.from_location_type, transfer.from_location_id),
      getLocationName(supabase, transfer.to_location_type, transfer.to_location_id),
      getUserName(supabase, transfer.requested_by ?? input.requested_by),
    ]);

    const message = transferApprovalMessage({
      from_location: fromName,
      to_location: toName,
      product_name: productName,
      qty: transfer.requested_qty,
      requester_name: requesterName,
    });

    await sendNotification(supabase, {
      recipient_user_id: approverId,
      type: "transfer_approval",
      message,
      channel: "both",
      related_entity_type: "transfer",
      related_entity_id: transfer.id,
    });

    return { notified: true, approver_user_id: approverId };
  }

  // write_off
  const { data: writeOff, error } = await supabase
    .from("write_offs")
    .select("id, product_id, location_type, location_id, quantity, reason, reported_by")
    .eq("id", input.entity_id)
    .single();
  if (error) throw error;

  const approverId = await findApproverUserId(supabase, writeOff.location_type, writeOff.location_id);

  if (!approverId) {
    console.error(
      `[request-approval] No approver found for write_off ${writeOff.id} (${writeOff.location_type}/${writeOff.location_id})`,
    );
    return { notified: false, approver_user_id: null };
  }

  const [productName, locationName, reporterName] = await Promise.all([
    getProductName(supabase, writeOff.product_id),
    getLocationName(supabase, writeOff.location_type, writeOff.location_id),
    getUserName(supabase, writeOff.reported_by ?? input.requested_by),
  ]);

  const message = writeOffApprovalMessage({
    product_name: productName,
    qty: writeOff.quantity,
    location_name: locationName,
    reason: writeOff.reason,
    reporter_name: reporterName,
  });

  await sendNotification(supabase, {
    recipient_user_id: approverId,
    type: "write_off_approval",
    message,
    channel: "both",
    related_entity_type: "write_off",
    related_entity_id: writeOff.id,
  });

  return { notified: true, approver_user_id: approverId };
}
