import type { FefoAllocation, FefoResult } from "@/lib/types";

export interface FefoCandidateBatch {
  batch_id: string;
  quantity: number;
  expiry_date: string;
}

/**
 * docs/02-BUSINESS-RULES.md §3 — pick oldest-expiry batches first until
 * requested_qty is covered. Callers on the client only use this for preview
 * (picking screen); the authoritative allocation always re-runs server-side
 * (see supabase/functions/_shared/fefo.ts) at sync/approve time.
 */
export function allocateFefo(
  batches: FefoCandidateBatch[],
  requestedQty: number,
): FefoResult {
  const sorted = [...batches]
    .filter((b) => b.quantity > 0)
    .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));

  let remaining = requestedQty;
  const allocations: FefoAllocation[] = [];

  for (const batch of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(batch.quantity, remaining);
    allocations.push({ batch_id: batch.batch_id, qty: take });
    remaining -= take;
  }

  return { allocations, shortfall: Math.max(remaining, 0) };
}
