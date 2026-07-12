# Business Rules

## 1. Kode Batch (QR Custom)

**Trigger:** staf gudang input goods receipt (produk + jumlah karton + isi per karton + tanggal expired dari kemasan + **harga beli per pack**).

**Payload QR** (JSON, di-encode ke QR code):
```json
{
  "type": "azza_batch_v1",
  "batch_id": "<uuid>",
  "product_id": "<uuid>",
  "batch_code": "B20260712-001",
  "expiry_date": "2026-10-12",
  "warehouse_id": "<uuid>",
  "received_at": "2026-07-12T09:00:00+07:00"
}
```

**`batch_id` (uuid `batches.id`, digenerate client) adalah identitas asli buat semua scan lookup** (put-away, picking, write-off) — bukan `batch_code`. Ini penting supaya goods receipt bisa **full offline**: uuid bisa digenerate di device tanpa round-trip ke server, jadi tidak ada risiko tabrakan walau 2 device offline bersamaan.

**Format `batch_code`:** `B{YYYYMMDD}-{urutan 3 digit per hari per gudang}` — cuma **label human-readable**, bukan primary lookup key. Contoh: batch ke-1 yang diterima gudang pada 12 Juli 2026 → `B20260712-001`. Digenerate **optimis di client** dari cache nomor urut terakhir yang diketahui device untuk gudang+hari itu (di-refresh tiap sync). Kalau 2 device di gudang sama kebetulan offline bersamaan dan menghasilkan nomor urut sama, ini **bukan blocker** (lookup tetap jalan lewat `batch_id`) — saat sync, server deteksi bentrok di constraint `(warehouse_id, batch_code)` dan otomatis tambah suffix (mis. `B20260712-001-b`) ke row yang datang belakangan, lalu label terkoreksi ini disinkronkan balik ke device.

**Granularitas:** 1 QR = 1 batch = 1 kali penerimaan untuk 1 produk. Dicetak di label yang ditempel di **karton/dus** (bukan per pack individual — lihat `00-PRD.md` §4 untuk alasan).

**Flow generate (offline-capable, sama seperti POS):**
1. Staf gudang pilih produk di aplikasi → input jumlah karton, isi pack per karton, tanggal expired dari kemasan, **harga beli per pack**.
2. Aplikasi hitung `received_qty` = jumlah karton × isi per karton, dalam satuan pack.
3. Aplikasi generate `id` (uuid) & `batch_code` (optimis, lihat di atas) **secara lokal** → insert row ke `batches` (termasuk `purchase_price`) di SQLite lokal via PowerSync, generate `qr_payload` dari data lokal ini.
4. Aplikasi render QR code di layar **langsung dari data lokal** (tidak perlu tunggu online) → staf print (printer label biasa, tidak perlu printer khusus) → tempel di karton.
5. Insert row ke `stock_movements` (`type='receipt'`, `reference_id=batches.id`) dan update/insert row `stock` (quantity bertambah) — lokal dulu, sync ke server saat online (lihat `09-POWERSYNC-CONFIG.md`).
6. Saat sync ke server: validasi/koreksi `batch_code` kalau bentrok (lihat di atas), lalu trigger jurnal otomatis (lihat §2 — Penerimaan Barang).

## 2. Mapping Jurnal Otomatis

Setiap event di bawah **wajib** generate row `journal_entries` + `journal_lines` (debit = credit) secara otomatis dari backend (bukan input manual), dipicu Edge Function terkait saat sync: `batches` → `/sync-batch-receipt`, `sales` → `/sync-sale`, `transfers`/`write_offs` → `/respond-approval` (lihat `04-API-SPEC.md`).

| Event | Debit | Credit |
|---|---|---|
| Penjualan tunai di POS | 1000 Kas | 4000 Penjualan |
| — mirror HPP | 5000 HPP | 1110 Persediaan Toko |
| Penjualan EDC/QRIS | 1010 Bank | 4000 Penjualan |
| — mirror HPP | 5000 HPP | 1110 Persediaan Toko |
| Terima barang dari supplier | 1100 Persediaan Gudang | 2000 Utang Usaha |
| Transfer gudang → toko | 1110 Persediaan Toko | 1100 Persediaan Gudang |
| Transfer gudang → gudang lain | 1100 Persediaan Gudang (tujuan) | 1100 Persediaan Gudang (asal) |
| Write-off di gudang | 5100 Beban Susut | 1100 Persediaan Gudang |
| Write-off di toko | 5100 Beban Susut | 1110 Persediaan Toko |
| Retur dari customer | 4000 Penjualan (debit, kontra) | 1000 Kas/1010 Bank |
| — mirror HPP | 1110 Persediaan Toko | 5000 HPP (kontra) |
| Bayar supplier | 2000 Utang Usaha | 1000 Kas/1010 Bank |
| Saldo awal (opening balance, saat go-live) | 1100/1110 Persediaan | 3000 Modal Owner |

**Nilai jurnal:**
- Sisi penjualan (Kas/Bank, Penjualan): `quantity × sale_items.unit_price` (snapshot harga jual saat transaksi).
- Sisi HPP/persediaan (penjualan, transfer, write-off): **satu `journal_entry` per event** (satu per `sales.id`/`transfers.id`/`write_offs.id`, via `reference_id`) — bukan per batch. Nilainya = **Σ (`quantity × batches.purchase_price`)** dijumlah dari semua row `stock_movements` yang `reference_id`-nya sama (kalau FEFO men-split ke beberapa batch harga beda, tinggal dijumlah, karena debit/credit tetap ke akun yang sama terlepas dari batch mana asalnya).
- Sisi penerimaan barang (Debit 1100 Persediaan Gudang): `received_qty × batches.purchase_price` dari batch yang baru diterima.
- **`estimated_loss_value` di `write_offs` juga pakai `quantity × batches.purchase_price`** (cost), bukan `products.price` (harga jual) — write-off mengurangi akun Persediaan (aset, dinilai at cost), bukan mengurangi pendapatan.

## 3. Algoritma FEFO

Dipakai saat: (a) staf gudang picking untuk transfer, (b) POS menentukan batch mana yang dikurangi saat penjualan.

```
FUNCTION allocate_fefo(product_id, location_type, location_id, requested_qty):
  batches = SELECT batch_id, quantity FROM stock
            JOIN batches ON stock.batch_id = batches.id
            WHERE stock.product_id = product_id
              AND stock.location_type = location_type
              AND stock.location_id = location_id
              AND stock.quantity > 0
            ORDER BY batches.expiry_date ASC   -- expired paling dekat duluan

  remaining = requested_qty
  allocations = []

  FOR EACH batch IN batches:
    IF remaining <= 0: BREAK
    take = MIN(batch.quantity, remaining)
    allocations.append({batch_id: batch.batch_id, qty: take})
    remaining -= take

  IF remaining > 0:
    RAISE "Stok tidak cukup" -- jangan biarkan oversell, block transaksi

  RETURN allocations
```

**Penting:** fungsi ini dipanggil di **backend** (bukan cuma di client), supaya konsisten walau ada beberapa device yang transaksi bersamaan. Untuk kasir yang transaksi offline, alokasi FEFO dihitung ulang saat sync ke server (lihat §4) — bukan diasumsikan benar dari hasil hitungan lokal, karena stok bisa berubah dari device lain sebelum sync selesai.

## 4. Offline-First & Sync (PowerSync + Supabase)

- Semua write dari aplikasi (POS, gudang) masuk ke **local SQLite** (via PowerSync SDK) dulu — UI langsung update, tidak menunggu network.
- PowerSync otomatis queue perubahan dan push ke Supabase begitu koneksi tersedia.
- **Konflik yang mungkin terjadi:** dua kasir di toko yang sama menjual produk terakhir yang tersisa secara bersamaan saat offline (device A dan device B sama-sama "berhasil" jual, padahal stok cuma cukup untuk satu).
  - **Resolusi:** saat sync, backend re-validasi setiap `sale_items` terhadap stok aktual di server (bukan cuma percaya angka dari client). Kalau stok tidak cukup:
    - Transaksi tetap **diterima** (barang sudah fisik terjual, tidak bisa dibatalkan begitu saja), tapi
    - Sistem catat sebagai **stock discrepancy** (flag khusus, muncul di dashboard owner) untuk diinvestigasi manual — jangan auto-reject penjualan yang sudah terjadi di dunia nyata.
- **Default conflict resolution** untuk data non-stok (mis. edit info produk): **last-write-wins** berdasarkan timestamp server, dengan audit log siapa yang mengubah apa (kolom `updated_by`, `updated_at` di tabel master).
- `sales.local_id` dipakai untuk dedup — kalau device retry sync karena koneksi putus di tengah jalan, backend cek `local_id` sudah pernah masuk atau belum sebelum insert ulang.

## 5. Approval Flow

### Transfer besar antar gudang/cabang
- Threshold "besar" = **configurable** (tabel `app_settings`, key `transfer_approval_threshold_qty` atau `_value` — nilai default sementara: semua transfer perlu approval, sampai owner tentukan threshold spesifik).
- Approver: **Kepala Gudang** dari gudang asal.
- Flow: staf pilih tujuan+produk+qty → sistem tampilkan rekomendasi batch FEFO (preview, lihat `04-API-SPEC.md` `/allocate-fefo`) → staf scan konfirmasi → submit insert row **`transfers`** (status `pending_approval`) → notifikasi ke Kepala Gudang (in-app + WA) → approve/reject → kalau approved, FEFO dialokasikan ulang final, `stock_movements` (bisa >1 row kalau split batch) baru di-insert di sini, stok baru bergerak saat ini (belum bergerak sama sekali saat status masih pending — `stock_movements` belum ada row-nya).

### Write-off
- Dicatat di titik kejadian: staf gudang (untuk barang di gudang) atau kasir/staf toko (untuk barang di toko).
- Approver: **Kepala Gudang** (kalau kejadian di gudang) atau **Kepala Cabang** (kalau kejadian di toko).
- **Threshold nominal eskalasi ke Owner:** configurable, key `write_off_escalation_threshold` di `app_settings` — **nilai belum ditentukan owner, jangan hardcode angka apapun**, default awal: semua write-off tetap perlu approval Kepala Gudang/Cabang, tidak ada auto-approve sampai owner tentukan threshold.
- Flow sama seperti transfer: `pending_approval` → notifikasi → approve/reject → kalau approved, stok berkurang + jurnal ter-generate.

## 6. Notifikasi — Trigger Events

Detail template pesan ada di `07-NOTIFICATIONS.md`. Daftar event yang wajib trigger notifikasi:

| Event | Penerima | Channel |
|---|---|---|
| Write-off butuh approval | Kepala Gudang/Cabang terkait | in-app + WA |
| Write-off di-approve/reject | Staf yang lapor | in-app |
| Transfer butuh approval | Kepala Gudang asal | in-app + WA |
| Stok produk di bawah minimum (threshold configurable per produk) | Kepala Gudang/Cabang lokasi terkait | in-app + WA |
| Batch mendekati expired (H-14, H-7 — configurable) | Kepala Gudang/Cabang lokasi terkait | in-app + WA |
| Stock discrepancy dari hasil sync offline | Owner | in-app + WA |
| Ringkasan harian (opsional, fase lanjut) | Owner | WA |
