import type { QrBatchPayload } from "@/lib/types";

/** docs/02-BUSINESS-RULES.md §1 — B{YYYYMMDD}-{NNN}, optimistic client-side label. */
export function formatBatchCode(date: Date, sequence: number): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const seq = String(sequence).padStart(3, "0");
  return `B${y}${m}${d}-${seq}`;
}

export function buildQrPayload(input: {
  batchId: string;
  productId: string;
  batchCode: string;
  expiryDate: string;
  warehouseId: string;
  receivedAt: string;
}): QrBatchPayload {
  return {
    type: "azza_batch_v1",
    batch_id: input.batchId,
    product_id: input.productId,
    batch_code: input.batchCode,
    expiry_date: input.expiryDate,
    warehouse_id: input.warehouseId,
    received_at: input.receivedAt,
  };
}

export function parseQrPayload(raw: string): QrBatchPayload | null {
  try {
    const data = JSON.parse(raw);
    if (data?.type === "azza_batch_v1" && data.batch_id && data.product_id) {
      return data as QrBatchPayload;
    }
    return null;
  } catch {
    return null;
  }
}
