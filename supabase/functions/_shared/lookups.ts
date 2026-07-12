// Small read helpers used by request-approval / respond-approval / cron
// functions to build human-readable notification messages.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { LocationType } from "./types.ts";

export async function getLocationName(
  supabase: SupabaseClient,
  locationType: LocationType,
  locationId: string,
): Promise<string> {
  const table = locationType === "warehouse" ? "warehouses" : "branches";
  const { data, error } = await supabase
    .from(table)
    .select("name")
    .eq("id", locationId)
    .single();
  if (error) throw error;
  return data.name as string;
}

export async function getProductName(
  supabase: SupabaseClient,
  productId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("products")
    .select("name")
    .eq("id", productId)
    .single();
  if (error) throw error;
  return data.name as string;
}

export async function getUserName(
  supabase: SupabaseClient,
  userId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("users")
    .select("name")
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data.name as string;
}

/**
 * Finds the approver for a transfer or write-off per
 * docs/02-BUSINESS-RULES.md §5:
 *  - transfer: Kepala Gudang of the warehouse asal (transfers always
 *    originate from a warehouse per the docs' flow description).
 *  - write_off: Kepala Gudang if it happened at a warehouse, Kepala Cabang
 *    if it happened at a branch.
 */
export async function findApproverUserId(
  supabase: SupabaseClient,
  locationType: LocationType,
  locationId: string,
): Promise<string | null> {
  const role = locationType === "warehouse" ? "kepala_gudang" : "kepala_cabang";
  const locationColumn = locationType === "warehouse" ? "warehouse_id" : "branch_id";

  const { data, error } = await supabase
    .from("users")
    .select("id")
    .eq("role", role)
    .eq(locationColumn, locationId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data?.id ?? null;
}

/** All active owners — used for stock-discrepancy / escalation notices. */
export async function findOwnerUserIds(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase
    .from("users")
    .select("id")
    .eq("role", "owner")
    .eq("is_active", true);
  if (error) throw error;
  return (data ?? []).map((r: { id: string }) => r.id);
}
