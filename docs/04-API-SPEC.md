# API Spec

> **Catatan penting:** karena stack pakai Supabase + PowerSync, sebagian besar CRUD **tidak butuh REST API custom** — dilakukan lewat query langsung ke local SQLite (PowerSync) yang otomatis sync ke Postgres, dengan akses dikontrol oleh RLS policies (lihat `06-ROLES-PERMISSIONS.md`). Dokumen ini fokus ke logika yang **butuh server-side processing** — ini yang perlu dibuat sebagai Supabase Edge Functions.

## 1. Edge Functions yang Dibutuhkan

### `POST /sync-batch-receipt`
- **Trigger:** dipanggil PowerSync backend connector saat row `batches` + `stock_movements`(type=receipt) (dibuat offline-capable di client, lihat `02-BUSINESS-RULES.md` §1 & `09-POWERSYNC-CONFIG.md`) masuk dari client. **Bukan trigger langsung saat staf submit** — QR sudah di-render dari data lokal duluan (supaya goods receipt tetap jalan offline), fungsi ini cuma proses lanjutan sisi server yang gak boleh dari client (jurnal).
- **Input:** row `batches` yang baru masuk (`id, product_id, warehouse_id, batch_code, purchase_price, received_qty, expiry_date, ...`) — `stock_movements`+`stock` sudah diterapkan langsung oleh connector (client-authored, aman karena additive).
- **Proses:** cek konflik `(warehouse_id, batch_code)` — kalau bentrok, tambah suffix ke `batch_code` (row yang datang belakangan menurut `created_at`) dan sync koreksi ini balik ke client → trigger jurnal (nilai = `received_qty × purchase_price`, `reference_id=batches.id`).
- **Output:** tidak ada respons langsung ke UI (proses ini async di belakang layar) — koreksi `batch_code` (kalau ada) sampai ke client lewat sync normal.

### `POST /allocate-fefo`
- **Trigger:** dipanggil server-side saat (a) picking transfer, (b) sale item disync dari client.
- **Input:** `product_id, location_type, location_id, requested_qty`
- **Proses:** jalankan algoritma FEFO (`02-BUSINESS-RULES.md` §3).
- **Output:** `{ allocations: [{batch_id, qty}], shortfall: number }` — kalau `shortfall > 0`, caller (sync handler) yang decide flag stock discrepancy, bukan Edge Function yang reject. Untuk transfer, hasil alokasi ini cuma **preview/rekomendasi** ke staf (belum insert apapun) — alokasi final dijalankan ulang di `/respond-approval` saat approve, supaya konsisten kalau stok berubah di antara waktu picking dan approve.

### `POST /submit-transfer`
- **Trigger:** staf gudang submit transfer setelah konfirmasi scan batch rekomendasi FEFO.
- **Input:** `product_id, from_location_type, from_location_id, to_location_type, to_location_id, requested_qty, requested_by`
- **Proses:** insert row `transfers` (status `pending_approval`), lalu panggil `/request-approval` (`type='transfer', entity_id=transfers.id`).
- **Output:** `{ transfer_id }`

### `POST /sync-sale`
- **Trigger:** dipanggil PowerSync backend connector saat `sales` + `sale_items` masuk dari client offline.
- **Proses:** validasi `local_id` belum pernah masuk (dedup) → panggil `/allocate-fefo` per item (hasil bisa lebih dari satu batch per item) → **insert satu row `stock_movements` (type=sale, `reference_type='sale'`, `reference_id=sales.id`) per batch hasil alokasi**, dengan `quantity` porsi masing-masing → update `stock` per row tersebut → generate **satu `journal_entry`** buat seluruh `sales.id` ini (HPP = Σ `quantity × batches.purchase_price` dari semua row `stock_movements` terkait, `02-BUSINESS-RULES.md` §2) → kalau ada shortfall, insert flag discrepancy + notifikasi ke Owner.

### `POST /request-approval`
- **Trigger:** submit transfer atau write-off yang butuh approval.
- **Input:** `type ('transfer'|'write_off'), entity_id, requested_by`
- **Proses:** set status `pending_approval`, tentukan approver berdasarkan role & lokasi (§5 di `02-BUSINESS-RULES.md`), insert row `notifications`, trigger kirim WA.

### `POST /respond-approval`
- **Input:** `entity_id, type ('transfer'|'write_off'), decision ('approve'|'reject'), approved_by`
- **Proses (approve):**
  1. Update `transfers.status`/`write_offs.status` → `approved`, isi `approved_by`/`approved_at`.
  2. **Transfer:** panggil ulang `/allocate-fefo` (`product_id`, `from_location_type/id`, `requested_qty` dari row `transfers`) untuk alokasi final (bisa beda dari preview picking kalau stok berubah) → insert satu row `stock_movements` per batch hasil alokasi (`reference_type='transfer'`, `reference_id=transfers.id`).
  3. **Write-off:** insert satu row `stock_movements` (`reference_type='write_off'`, `reference_id=write_offs.id`) — selalu satu batch, karena `write_offs.batch_id` sudah fix dari hasil scan staf (bukan FEFO otomatis).
  4. Update `stock` per row `stock_movements` yang baru → generate **satu `journal_entry`** buat `transfers.id`/`write_offs.id` ini (nilai = Σ `quantity × batches.purchase_price` dari semua row `stock_movements` terkait).
- **Proses (reject):** update status jadi `rejected`, notifikasi balik ke pelapor, **tidak ada row `stock_movements` yang di-insert**.

### `POST /send-notification`
- **Input:** `recipient_user_id, type, message, channel`
- **Proses:** insert row `notifications`, kalau channel termasuk `whatsapp` → panggil Meta Cloud API (nomor pengirim terpisah, lihat `03-ARCHITECTURE.md`), update `status` & `sent_at`.
- **Dipanggil dari:** cron job (untuk expiry/low-stock check harian) + trigger langsung dari event lain (approval request, dll).

### `POST /export-report`
- **Input:** `report_type ('journal'|'stock'|'sales'), date_from, date_to, branch_id?, warehouse_id?`
- **Proses:** query data sesuai filter, generate file `.xlsx` (server-side pakai `exceljs`), return signed URL download dari Supabase Storage.

## 2. Cron Jobs (Supabase scheduled functions)

| Job | Jadwal | Fungsi |
|---|---|---|
| `check-expiry-alerts` | Harian, pagi | Scan `batches` yang mendekati `expiry_date` (H-14, H-7 configurable), trigger `/send-notification` ke Kepala Gudang/Cabang terkait |
| `check-low-stock` | Harian | Scan `stock` di bawah threshold per produk/lokasi, trigger notifikasi |
| `daily-summary` (opsional, fase lanjut) | Malam | Kirim ringkasan omzet & stok ke Owner via WA |

## 3. Realtime Subscriptions (Supabase Realtime)

Dipakai untuk update dashboard owner secara live tanpa refresh:
- `journal_entries` insert → update angka di dashboard
- `notifications` insert (filtered by `recipient_user_id = current_user`) → badge notifikasi in-app
- `stock` update → dashboard stok real-time per lokasi
