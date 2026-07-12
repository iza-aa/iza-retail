// Indonesian WhatsApp/in-app message templates.
// docs/07-NOTIFICATIONS.md §3 — verbatim text, placeholders filled in.

export function writeOffApprovalMessage(input: {
  product_name: string;
  qty: number;
  location_name: string;
  reason: string;
  reporter_name: string;
}): string {
  return `[Azza] Perlu approval write-off
Produk: ${input.product_name}
Jumlah: ${input.qty} pack
Lokasi: ${input.location_name}
Alasan: ${input.reason}
Dilaporkan oleh: ${input.reporter_name}
Buka aplikasi untuk approve/reject.`;
}

export function transferApprovalMessage(input: {
  from_location: string;
  to_location: string;
  product_name: string;
  qty: number;
  requester_name: string;
}): string {
  return `[Azza] Perlu approval transfer
Dari: ${input.from_location} → ${input.to_location}
Produk: ${input.product_name} (${input.qty} pack)
Diajukan oleh: ${input.requester_name}
Buka aplikasi untuk approve/reject.`;
}

export function lowStockMessage(input: {
  product_name: string;
  location_name: string;
  qty: number;
}): string {
  return `[Azza] Stok menipis
${input.product_name} di ${input.location_name}: sisa ${input.qty} pack`;
}

export function expiryAlertMessage(input: {
  product_name: string;
  batch_code: string;
  expiry_date: string;
  days_left: number;
  location_name: string;
}): string {
  return `[Azza] Batch mendekati expired
${input.product_name} — batch ${input.batch_code}
Expired: ${input.expiry_date} (H-${input.days_left})
Lokasi: ${input.location_name}`;
}

export function stockDiscrepancyMessage(input: {
  product_name: string;
  location_name: string;
  qty: number;
}): string {
  return `[Azza] Ada selisih stok perlu dicek
${input.product_name} di ${input.location_name}
Sistem vs transaksi: selisih ${input.qty} pack
Kemungkinan penyebab: transaksi offline bersamaan.`;
}

// Not explicitly templated in docs/07-NOTIFICATIONS.md §3 (only the request
// side has a template) — decided/rejected notifications back to the
// reporter/requester are in-app only (docs §1: staf cukup in-app), so kept
// short and functional rather than trying to match a WA template shape.

export function writeOffDecidedMessage(input: {
  product_name: string;
  qty: number;
  location_name: string;
  decision: "approved" | "rejected";
}): string {
  const verb = input.decision === "approved" ? "disetujui" : "ditolak";
  return `[Azza] Write-off ${verb}
Produk: ${input.product_name} (${input.qty} pack)
Lokasi: ${input.location_name}`;
}

export function transferDecidedMessage(input: {
  product_name: string;
  qty: number;
  from_location: string;
  to_location: string;
  decision: "approved" | "rejected";
}): string {
  const verb = input.decision === "approved" ? "disetujui" : "ditolak";
  return `[Azza] Transfer ${verb}
Produk: ${input.product_name} (${input.qty} pack)
Dari: ${input.from_location} → ${input.to_location}`;
}
