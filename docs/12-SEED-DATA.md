# Seed Data (Development)

> Data dummy untuk development & testing. **Bukan** data produksi — `08-OPEN-DECISIONS.md` #5 menegaskan jangan pre-seed produk asli owner. Ini murni supaya agent/tester bisa menjalankan & menguji sistem. Tandai semua dengan flag/prefix yang jelas supaya gampang dihapus sebelum go-live.

## Prinsip

- Semua data dev pakai penanda jelas (mis. nama diawali "DEV -" atau tabel `app_settings` punya flag `is_seed_environment=true`).
- Cukup untuk mengetes semua role, alur transaksi, FEFO (butuh beberapa batch dengan expired berbeda), approval, dan laporan.

## 1. Toko & Gudang

```sql
-- 3 toko
INSERT INTO branches (id, name, address, phone, is_active) VALUES
  ('11111111-0000-0000-0000-000000000001', 'DEV - Toko Pusat', 'Jl. Contoh 1', '0800000001', true),
  ('11111111-0000-0000-0000-000000000002', 'DEV - Toko Cabang 2', 'Jl. Contoh 2', '0800000002', true),
  ('11111111-0000-0000-0000-000000000003', 'DEV - Toko Cabang 3', 'Jl. Contoh 3', '0800000003', true);

-- 3 gudang
INSERT INTO warehouses (id, name, address, phone, is_active) VALUES
  ('22222222-0000-0000-0000-000000000001', 'DEV - Gudang A', 'Jl. Gudang 1', '0800000011', true),
  ('22222222-0000-0000-0000-000000000002', 'DEV - Gudang B', 'Jl. Gudang 2', '0800000012', true),
  ('22222222-0000-0000-0000-000000000003', 'DEV - Gudang C', 'Jl. Gudang 3', '0800000013', true);
```

## 2. Users (satu per role, minimal)

> Buat via Supabase Auth dulu (email+password), lalu insert profil ke `users` dengan `id` = auth uid. Password dev seragam, mis. `Passw0rd!` — ganti/hapus sebelum produksi.

```sql
INSERT INTO users (id, name, phone, role, branch_id, warehouse_id, is_active) VALUES
  ('<auth_uid_owner>',  'DEV - Owner',          '0811000001', 'owner',          NULL, NULL, true),
  ('<auth_uid_kg>',     'DEV - Kepala Gudang A','0811000002', 'kepala_gudang',  NULL, '22222222-0000-0000-0000-000000000001', true),
  ('<auth_uid_sg>',     'DEV - Staf Gudang A',  '0811000003', 'staf_gudang',    NULL, '22222222-0000-0000-0000-000000000001', true),
  ('<auth_uid_kc>',     'DEV - Kepala Cabang',  '0811000004', 'kepala_cabang',  '11111111-0000-0000-0000-000000000001', NULL, true),
  ('<auth_uid_kasir>',  'DEV - Kasir',          '0811000005', 'kasir',          '11111111-0000-0000-0000-000000000001', NULL, true);
```

## 3. Produk (contoh generik, BUKAN daftar asli owner)

```sql
INSERT INTO products (id, sku, name, category, barcode_manufacturer, unit, weight_grams, price, bpom_number, bpom_expiry_date, is_active) VALUES
  ('33333333-0000-0000-0000-000000000001', 'DEV-NGT-500', 'DEV - Nugget Ayam 500g', 'Olahan Ayam',    '8990000000011', 'pack', 500, 35000, 'BPOM-DEV-001', '2027-12-31', true),
  ('33333333-0000-0000-0000-000000000002', 'DEV-SOS-500', 'DEV - Sosis Ayam 500g',  'Olahan Ayam',    '8990000000028', 'pack', 500, 30000, 'BPOM-DEV-002', '2027-12-31', true),
  ('33333333-0000-0000-0000-000000000003', 'DEV-BKS-250', 'DEV - Bakso Ikan 250g',  'Olahan Seafood', '8990000000035', 'pack', 250, 25000, 'BPOM-DEV-003', '2027-12-31', true);
```

## 4. Batch (beberapa expired berbeda untuk tes FEFO)

```sql
-- 2 batch produk Nugget dengan expired berbeda → FEFO harus pilih yang lebih awal duluan
INSERT INTO batches (id, product_id, batch_code, qr_payload, expiry_date, received_at_warehouse_id, received_by, received_qty, purchase_price) VALUES
  ('44444444-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000001', 'B20260701-001', '{"type":"azza_batch_v1","batch_id":"44444444-0000-0000-0000-000000000001","product_id":"33333333-0000-0000-0000-000000000001","batch_code":"B20260701-001","expiry_date":"2026-09-30","warehouse_id":"22222222-0000-0000-0000-000000000001","received_at":"2026-07-01T09:00:00+07:00"}', '2026-09-30', '22222222-0000-0000-0000-000000000001', '<auth_uid_sg>', 100, 22000),
  ('44444444-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000001', 'B20260710-001', '{"type":"azza_batch_v1","batch_id":"44444444-0000-0000-0000-000000000002","product_id":"33333333-0000-0000-0000-000000000001","batch_code":"B20260710-001","expiry_date":"2026-11-30","warehouse_id":"22222222-0000-0000-0000-000000000001","received_at":"2026-07-10T09:00:00+07:00"}', '2026-11-30', '22222222-0000-0000-0000-000000000001', '<auth_uid_sg>', 100, 22500);
```

## 5. Stock (saldo awal untuk batch di atas)

```sql
INSERT INTO stock (id, product_id, batch_id, location_type, location_id, quantity) VALUES
  ('55555555-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000001', 'warehouse', '22222222-0000-0000-0000-000000000001', 100),
  ('55555555-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000002', 'warehouse', '22222222-0000-0000-0000-000000000001', 100);
```

## 6. Chart of Accounts

Sudah didefinisikan di `01-DATABASE-SCHEMA.md` (seed minimum). Pastikan itu ter-insert sebelum ada transaksi.

## 7. App Settings (nilai default dev)

```sql
INSERT INTO app_settings (key, value) VALUES
  ('write_off_escalation_threshold', NULL),        -- belum ditentukan owner
  ('transfer_approval_threshold_qty', '0'),        -- 0 = semua transfer perlu approval (default aman)
  ('low_stock_threshold_default', '20'),
  ('expiry_alert_days_before', '14,7'),
  ('business_name', 'Azza Frozen Food (DEV)'),
  ('is_seed_environment', 'true');
```

## Skenario Uji yang Disarankan

1. **FEFO:** transfer 120 pack Nugget dari Gudang A → sistem harus ambil 100 dari batch expired 2026-09-30 dulu, sisa 20 dari batch 2026-11-30.
2. **Offline sale:** matikan network, lakukan penjualan di kasir, nyalakan network → verifikasi sync tanpa duplikat + jurnal ter-generate.
3. **Approval:** ajukan write-off dari toko → login sebagai Kepala Cabang → approve → cek stok berkurang + jurnal.
4. **Laporan:** setelah beberapa transaksi, buka Neraca → pastikan balance; buka Laba-Rugi → cek Laba Kotor/Bersih.
5. **RBAC:** login sebagai kasir → pastikan tidak bisa akses dashboard owner/laporan/gudang lain.
