# Roles & Permissions (RBAC)

> Tidak ada role Finance terpisah — Owner memegang pembukuan & eskalasi approval tertinggi. Implementasi via Supabase RLS policies berbasis kolom `role` + `branch_id`/`warehouse_id` di tabel `users`.

## Matrix Ringkas

| Modul / Aksi | Owner | Kepala Gudang | Staf Gudang | Kepala Cabang | Kasir |
|---|---|---|---|---|---|
| Setup toko/gudang baru | ✅ | ❌ | ❌ | ❌ | ❌ |
| Kelola user & role | ✅ | ❌ (bisa lihat staf di gudangnya) | ❌ | ❌ (bisa lihat kasir di cabangnya) | ❌ |
| Kelola produk (tambah/edit) | ✅ | ❌ (bisa request) | ❌ | ❌ (bisa request) | ❌ |
| Goods receipt (generate batch QR) | ✅ | ✅ (gudangnya) | ✅ (gudangnya) | ❌ | ❌ |
| Picking & transfer (submit) | ✅ | ✅ (gudangnya) | ✅ (gudangnya) | ❌ | ❌ |
| Approve transfer | ✅ | ✅ (gudang asal) | ❌ | ❌ | ❌ |
| Write-off (submit/lapor) | ✅ | ✅ (gudangnya) | ✅ (gudangnya) | ✅ (cabangnya) | ✅ (cabangnya, terbatas) |
| Approve write-off | ✅ (eskalasi di atas threshold) | ✅ (write-off di gudangnya) | ❌ | ✅ (write-off di cabangnya) | ❌ |
| Transaksi POS | ❌ (tidak relevan) | ❌ | ❌ | ✅ (cabangnya) | ✅ (cabangnya) |
| Lihat stok — lokasi sendiri | ✅ (semua) | ✅ | ✅ | ✅ | ✅ (view only) |
| Lihat stok — lokasi lain | ✅ | ❌ | ❌ | ❌ | ❌ |
| Lihat laporan keuangan | ✅ (semua) | ❌ | ❌ | ❌ (omzet cabangnya saja) | ❌ |
| Export laporan Excel | ✅ | ❌ | ❌ | ❌ | ❌ |
| Terima notifikasi WA | ✅ (semua jenis) | ✅ (scope gudangnya) | ❌ (in-app saja) | ✅ (scope cabangnya) | ❌ (in-app saja) |
| Ubah `app_settings` (threshold, dll) | ✅ | ❌ | ❌ | ❌ | ❌ |

## Implementasi RLS (contoh pola, sesuaikan per tabel)

```sql
-- Contoh: stock hanya bisa dibaca oleh user yang scope-nya cocok, atau owner
CREATE POLICY "stock_select_scoped" ON stock
FOR SELECT
USING (
  (SELECT role FROM users WHERE id = auth.uid()) = 'owner'
  OR (
    location_type = 'warehouse'
    AND location_id = (SELECT warehouse_id FROM users WHERE id = auth.uid())
  )
  OR (
    location_type = 'branch'
    AND location_id = (SELECT branch_id FROM users WHERE id = auth.uid())
  )
);
```

Pola yang sama diulang untuk `stock_movements`, `transfers`, `write_offs`, `batches`, `sales`, `notifications` — selalu scoped ke `branch_id`/`warehouse_id` user kecuali role `owner`.

**Tabel yang HANYA bisa ditulis lewat Edge Function (bukan langsung dari client), meski RLS mengizinkan SELECT:**
- `journal_entries` / `journal_lines` — harus lewat proses otomatis, tidak ada input manual sama sekali (mencegah pembukuan yang tidak konsisten).
- `stock_movements` type `sale`/`transfer`/`write_off` — butuh alokasi FEFO/validasi stok server (rawan race condition antar device), client tidak pernah insert langsung (lihat `09-POWERSYNC-CONFIG.md`).

**Tabel yang boleh diisi client langsung (offline-first), tapi diproses lanjut oleh Edge Function saat sync:**
- `batches` + `stock_movements` type `receipt` — client generate `id` & `batch_code` optimis, insert lokal (termasuk stock_movements & increment `stock`, aman karena additive/tidak butuh baca stok existing), `qr_payload` dirender dari data lokal (goods receipt tetap jalan offline). Edge Function `/sync-batch-receipt` cuma koreksi konflik `batch_code` + generate jurnal saat sync (lihat `02-BUSINESS-RULES.md` §1).
- `transfers`, `write_offs` — insert lokal oleh staf, Edge Function `/request-approval` yang urus notifikasi approver.
