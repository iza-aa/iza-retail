# PowerSync Configuration

> Bagian paling asing & paling berisiko dari sistem. `02-BUSINESS-RULES.md` §4 punya aturan resolusi konflik; file ini spec konkret sync rules + backend connector. Referensi: dokumentasi resmi PowerSync + Supabase integration.

## 1. Konsep

- PowerSync sync data dari Postgres (Supabase) ke **SQLite lokal** di tiap device, dipartisi lewat **sync rules** (bucket).
- Aplikasi baca/tulis ke SQLite lokal → PowerSync push perubahan ke Supabase lewat **backend connector** (`uploadData`).
- Yang di-sync ke tiap device **hanya data yang relevan untuk role & lokasi user** — bukan seluruh database. Ini penting untuk performa (device kasir nggak perlu tarik data gudang atau cabang lain) dan keamanan (selaras dengan RLS di `06-ROLES-PERMISSIONS.md`).

## 2. Sync Rules (bucket definitions)

Parameter global: `request.user_id()` (dari token auth), plus `branch_id`/`warehouse_id`/`role` yang di-resolve dari tabel `users`.

```yaml
# powersync-sync-rules.yaml (contoh — sesuaikan sintaks dengan versi PowerSync terbaru)

bucket_definitions:
  # Data master yang dibutuhkan semua device (read-only di client)
  global_master:
    data:
      - SELECT * FROM products WHERE is_active = true
      - SELECT * FROM chart_of_accounts
      - SELECT id, name, is_active FROM branches WHERE is_active = true
      - SELECT id, name, is_active FROM warehouses WHERE is_active = true
      - SELECT * FROM app_settings

  # Data spesifik per cabang (untuk kasir & kepala cabang)
  branch_scoped:
    parameters: SELECT branch_id FROM users WHERE id = request.user_id() AND branch_id IS NOT NULL
    data:
      - SELECT * FROM stock WHERE location_type = 'branch' AND location_id = bucket.branch_id
      - SELECT * FROM sales WHERE branch_id = bucket.branch_id
      - SELECT si.* FROM sale_items si JOIN sales s ON si.sale_id = s.id WHERE s.branch_id = bucket.branch_id
      - SELECT * FROM stock_movements WHERE (from_location_type = 'branch' AND from_location_id = bucket.branch_id) OR (to_location_type = 'branch' AND to_location_id = bucket.branch_id)
      - SELECT * FROM transfers WHERE (from_location_type = 'branch' AND from_location_id = bucket.branch_id) OR (to_location_type = 'branch' AND to_location_id = bucket.branch_id)
      - SELECT * FROM write_offs WHERE location_type = 'branch' AND location_id = bucket.branch_id
      - SELECT * FROM batches WHERE id IN (SELECT batch_id FROM stock WHERE location_type = 'branch' AND location_id = bucket.branch_id)

  # Data spesifik per gudang (untuk staf & kepala gudang)
  warehouse_scoped:
    parameters: SELECT warehouse_id FROM users WHERE id = request.user_id() AND warehouse_id IS NOT NULL
    data:
      - SELECT * FROM stock WHERE location_type = 'warehouse' AND location_id = bucket.warehouse_id
      - SELECT * FROM stock_movements WHERE (from_location_type = 'warehouse' AND from_location_id = bucket.warehouse_id) OR (to_location_type = 'warehouse' AND to_location_id = bucket.warehouse_id)
      - SELECT * FROM transfers WHERE (from_location_type = 'warehouse' AND from_location_id = bucket.warehouse_id) OR (to_location_type = 'warehouse' AND to_location_id = bucket.warehouse_id)
      - SELECT * FROM write_offs WHERE location_type = 'warehouse' AND location_id = bucket.warehouse_id
      - SELECT * FROM batches WHERE received_at_warehouse_id = bucket.warehouse_id OR id IN (SELECT batch_id FROM stock WHERE location_type = 'warehouse' AND location_id = bucket.warehouse_id)

  # Notifikasi milik user
  user_notifications:
    parameters: SELECT id AS user_id FROM users WHERE id = request.user_id()
    data:
      - SELECT * FROM notifications WHERE recipient_user_id = bucket.user_id
```

**Catatan:**
- **Owner tidak pakai offline-first berat.** Dashboard owner sebagian besar online (butuh konsolidasi semua lokasi + realtime). Owner bisa akses lewat query online biasa ke Supabase (dengan RLS role=owner yang mengizinkan lihat semua), tidak perlu sync seluruh database ke device. Jadi tidak ada bucket "owner sync everything" — itu akan berat dan tidak perlu.
- **Jurnal (`journal_entries`/`journal_lines`) tidak di-sync ke device manapun.** Dihitung & disimpan server-side, dilihat owner via query online. Tidak perlu ada di SQLite lokal.

## 3. Backend Connector (`uploadData`)

Client mengumpulkan operasi lokal (insert/update/delete) dalam antrean; PowerSync memanggil `uploadData` untuk menerapkannya ke Supabase saat online. Logika penting:

```
FUNCTION uploadData(transaction):
  FOR EACH op IN transaction.crud:
    SWITCH op.table:

      CASE 'sales':
        # Jangan langsung insert mentah — lewati Edge Function /sync-sale
        # yang handle dedup (local_id), FEFO re-validation, jurnal, discrepancy flag
        CALL edge_function('/sync-sale', op.opData)

      CASE 'sale_items':
        # Ditangani bersama 'sales' di /sync-sale — skip individual
        CONTINUE

      CASE 'batches':
        # Goods receipt dibuat offline-first di client (lihat 02 §1) — row ini
        # sudah lengkap (termasuk batch_id & batch_code optimis buat QR).
        # Apply langsung ke Supabase (upsert by id), lalu proses sisi server
        # (cek/koreksi konflik batch_code, generate jurnal).
        APPLY op TO supabase
        CALL edge_function('/sync-batch-receipt', op.opData)

      CASE 'stock_movements' WHERE type = 'receipt':
        # AMAN ditulis client offline — receipt cuma NAMBAH stok baru (tidak
        # butuh baca stok existing / alokasi FEFO), jadi tidak ada risiko race
        # condition antar device. Apply langsung, idempoten by id (retry-safe).
        APPLY op TO supabase

      CASE 'transfers':
        CALL edge_function('/submit-transfer', op.opData)
        CALL edge_function('/request-approval', {type:'transfer', entity_id: op.opData.id, requested_by: op.opData.requested_by})

      CASE 'write_offs':
        APPLY op TO supabase
        CALL edge_function('/request-approval', {type:'write_off', entity_id: op.opData.id, requested_by: op.opData.reported_by})

      CASE 'stock_movements' WHERE type IN ('sale', 'transfer', 'write_off'):
        # Client TIDAK PERNAH menulis jenis ini secara lokal sama sekali — beda
        # dari 'receipt', ketiganya butuh baca stok existing (FEFO/validasi),
        # rawan race condition antar device kalau dihitung offline blind.
        # Row-nya cuma pernah dibuat server-side: sale lewat /sync-sale,
        # transfer/write-off lewat /respond-approval. Kalau ada op masuk ke
        # sini berarti bug di client — reject & log.
        RAISE "stock_movements type sale/transfer/write_off tidak boleh ditulis dari client"

      DEFAULT:
        # Master data non-transaksional (mis. edit produk oleh owner online)
        # apply langsung ke Supabase via REST, last-write-wins
        APPLY op TO supabase

  transaction.complete()
```

**Prinsip:**
- **Receipt** (goods receipt): additive, tidak butuh baca stok existing → aman ditulis client offline langsung ke `batches` + `stock_movements` + `stock` (increment). Server cuma koreksi `batch_code` kalau bentrok + generate jurnal.
- **Sale/transfer/write-off**: butuh alokasi FEFO/validasi terhadap stok existing (rawan race condition multi-device) → client cuma boleh tulis tabel *sumber event* (`sales`/`sale_items`, `transfers`, `write_offs`), **tidak pernah** tulis `stock_movements`/`stock`/`journal_entries` langsung. Edge Function yang urus alokasi final + insert movement + jurnal saat sync (lihat `04-API-SPEC.md`).

## 4. Penanganan Kegagalan Sync

- Kalau `uploadData` gagal (network putus di tengah, error server), PowerSync **retry otomatis** — operasi tetap di antrean lokal, tidak hilang.
- Idempotency wajib: Edge Function `/sync-sale` cek `local_id` sudah pernah masuk sebelum insert (lihat `02-BUSINESS-RULES.md` §4) supaya retry tidak bikin duplikat.
- Untuk operasi non-sale, gunakan pola upsert berbasis id yang digenerate client (uuid) supaya retry idempoten.

## 5. Storage Eviction (khusus iOS — penting untuk offline-first)

- iOS bisa menghapus storage PWA (termasuk SQLite/IndexedDB yang dipakai PowerSync) kalau app tidak dibuka beberapa minggu. Ada juga batasan ~7 hari untuk script-writable storage.
- **Mitigasi:**
  - Device yang dipakai harian (kasir, staf gudang) praktis aman — rutin dibuka jadi tidak kena eviction.
  - Tetap jangan jadikan SQLite lokal satu-satunya tempat data penting bertahan — PowerSync yang rutin push ke Supabase adalah jaring pengaman. Data yang sudah sync aman di server walau lokal terhapus.
  - Saat app dibuka setelah lama nganggur dan storage lokal ternyata kosong, PowerSync akan re-sync dari server (butuh online sekali di awal) — pastikan ada indikator loading saat re-hydration ini.
