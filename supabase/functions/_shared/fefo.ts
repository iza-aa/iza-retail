// FEFO (First-Expired-First-Out) allocation algorithm.
// docs/02-BUSINESS-RULES.md §3.
//
// This is a deliberate duplicate of d:\iza-retail\lib\fefo.ts — that copy is
// used for client-side *preview* only (picking screen); this copy is the
// authoritative server-side allocation run at sync/approve time. Behavior
// must stay identical between the two.

export interface FefoCandidateBatch {
  batch_id: string;
  quantity: number;
  expiry_date: string;
}

export interface FefoAllocation {
  batch_id: string;
  qty: number;
}

export interface FefoResult {
  allocations: FefoAllocation[];
  shortfall: number;
}

/**
 * Pure function: pick oldest-expiry batches first until requested_qty is
 * covered. Does not touch the database — callers are responsible for
 * fetching candidate rows (see `_shared/allocate.ts`) and for deciding what
 * to do with `shortfall > 0` (never reject here — see
 * docs/02-BUSINESS-RULES.md §4, "jangan auto-reject penjualan yang sudah
 * terjadi di dunia nyata").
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
