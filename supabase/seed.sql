-- ============================================================================
-- seed.sql — Development seed data (NOT production data)
--
-- Transcribed from docs/12-SEED-DATA.md. Purely for dev/testing: exercising
-- every role, FEFO (multiple batches with different expiry), approvals, and
-- reports. Everything is prefixed "DEV -" so it's easy to spot and purge
-- before go-live (see docs/08-OPEN-DECISIONS.md checklist).
--
-- Run order: after 0001_init.sql and 0002_rls.sql have been applied.
-- Uses `ON CONFLICT ... DO NOTHING` throughout so it's safe to re-run against
-- an already-seeded dev database.
--
-- IMPORTANT — auth-dependent sections (users, batches.received_by):
-- `users.id` is a foreign key into `auth.users(id)`, and `batches.received_by`
-- is a foreign key into `users(id)`. Those rows do not exist until you have
-- created the corresponding Supabase Auth accounts by hand (Supabase Studio ->
-- Authentication -> Add user, or the Admin API), e.g.:
--   owner@dev.local / kepala_gudang@dev.local / staf_gudang@dev.local /
--   kepala_cabang@dev.local / kasir@dev.local, password `Passw0rd!` (dev only —
--   change/remove before production, per docs/12-SEED-DATA.md §2).
-- The placeholders below (REPLACE_WITH_AUTH_UID_*) are deliberately NOT valid
-- UUIDs — running this file unmodified will fail loudly with a
-- "invalid input syntax for type uuid" error on those statements rather than
-- silently inserting bogus-but-plausible rows. Search/replace each placeholder
-- with the real `auth.users.id` for that dev account before running this
-- section.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Toko & Gudang (no auth dependency — safe to run immediately)
-- ----------------------------------------------------------------------------

INSERT INTO branches (id, name, address, phone, is_active) VALUES
  ('11111111-0000-0000-0000-000000000001', 'DEV - Toko Pusat', 'Jl. Contoh 1', '0800000001', true),
  ('11111111-0000-0000-0000-000000000002', 'DEV - Toko Cabang 2', 'Jl. Contoh 2', '0800000002', true),
  ('11111111-0000-0000-0000-000000000003', 'DEV - Toko Cabang 3', 'Jl. Contoh 3', '0800000003', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO warehouses (id, name, address, phone, is_active) VALUES
  ('22222222-0000-0000-0000-000000000001', 'DEV - Gudang A', 'Jl. Gudang 1', '0800000011', true),
  ('22222222-0000-0000-0000-000000000002', 'DEV - Gudang B', 'Jl. Gudang 2', '0800000012', true),
  ('22222222-0000-0000-0000-000000000003', 'DEV - Gudang C', 'Jl. Gudang 3', '0800000013', true)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Users (one per role) — REQUIRES real Supabase Auth accounts first.
-- Replace every REPLACE_WITH_AUTH_UID_* below with the real auth.users.id for
-- that dev account before running this block.
-- ----------------------------------------------------------------------------

INSERT INTO users (id, name, phone, role, branch_id, warehouse_id, is_active) VALUES
  ('49dce174-72bf-49b7-a4dc-5a3c292de9ed',  'DEV - Owner',           '0811000001', 'owner',         NULL, NULL, true),
  ('e377ad7d-3eee-4527-9e20-1fc138077d76',     'DEV - Kepala Gudang A',  '0811000002', 'kepala_gudang', NULL, '22222222-0000-0000-0000-000000000001', true),
  ('dd938c46-7915-4740-9d0c-ff31dc5e3012',     'DEV - Staf Gudang A',    '0811000003', 'staf_gudang',   NULL, '22222222-0000-0000-0000-000000000001', true),
  ('6993f684-c49e-465d-88f2-6315634c29bf',     'DEV - Kepala Cabang',    '0811000004', 'kepala_cabang', '11111111-0000-0000-0000-000000000001', NULL, true),
  ('b5bf4a57-3a6d-4c00-a2db-e0752024f5d6',  'DEV - Kasir',            '0811000005', 'kasir',         '11111111-0000-0000-0000-000000000001', NULL, true)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Produk (contoh generik, BUKAN daftar SKU asli owner — docs/08 #5)
-- No auth dependency — safe to run immediately.
-- ----------------------------------------------------------------------------

INSERT INTO products (id, sku, name, category, barcode_manufacturer, unit, weight_grams, price, bpom_number, bpom_expiry_date, is_active) VALUES
  ('33333333-0000-0000-0000-000000000001', 'DEV-NGT-500', 'DEV - Nugget Ayam 500g', 'Olahan Ayam',    '8990000000011', 'pack', 500, 35000, 'BPOM-DEV-001', '2027-12-31', true),
  ('33333333-0000-0000-0000-000000000002', 'DEV-SOS-500', 'DEV - Sosis Ayam 500g',  'Olahan Ayam',    '8990000000028', 'pack', 500, 30000, 'BPOM-DEV-002', '2027-12-31', true),
  ('33333333-0000-0000-0000-000000000003', 'DEV-BKS-250', 'DEV - Bakso Ikan 250g',  'Olahan Seafood', '8990000000035', 'pack', 250, 25000, 'BPOM-DEV-003', '2027-12-31', true)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 4. Batch (2 batches, different expiry, for FEFO testing) — REQUIRES the
-- Staf Gudang A auth account substituted above (received_by FK).
-- ----------------------------------------------------------------------------

INSERT INTO batches (id, product_id, batch_code, qr_payload, expiry_date, received_at_warehouse_id, received_by, received_qty, purchase_price) VALUES
  ('44444444-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000001', 'B20260701-001',
   '{"type":"azza_batch_v1","batch_id":"44444444-0000-0000-0000-000000000001","product_id":"33333333-0000-0000-0000-000000000001","batch_code":"B20260701-001","expiry_date":"2026-09-30","warehouse_id":"22222222-0000-0000-0000-000000000001","received_at":"2026-07-01T09:00:00+07:00"}',
   '2026-09-30', '22222222-0000-0000-0000-000000000001', 'dd938c46-7915-4740-9d0c-ff31dc5e3012', 100, 22000),
  ('44444444-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000001', 'B20260710-001',
   '{"type":"azza_batch_v1","batch_id":"44444444-0000-0000-0000-000000000002","product_id":"33333333-0000-0000-0000-000000000001","batch_code":"B20260710-001","expiry_date":"2026-11-30","warehouse_id":"22222222-0000-0000-0000-000000000001","received_at":"2026-07-10T09:00:00+07:00"}',
   '2026-11-30', '22222222-0000-0000-0000-000000000001', 'dd938c46-7915-4740-9d0c-ff31dc5e3012', 100, 22500)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. Stock (opening balances for the batches above) — depends on §4.
-- ----------------------------------------------------------------------------

INSERT INTO stock (id, product_id, batch_id, location_type, location_id, quantity) VALUES
  ('55555555-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000001', 'warehouse', '22222222-0000-0000-0000-000000000001', 100),
  ('55555555-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000002', 'warehouse', '22222222-0000-0000-0000-000000000001', 100)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 6. Chart of Accounts — already seeded by 0001_init.sql. Nothing to do here.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 7. App Settings (dev defaults) — no auth dependency.
-- ----------------------------------------------------------------------------

INSERT INTO app_settings (key, value) VALUES
  ('write_off_escalation_threshold', NULL),        -- belum ditentukan owner, docs/08-OPEN-DECISIONS.md #1
  ('transfer_approval_threshold_qty', '0'),         -- 0 = semua transfer perlu approval (default aman)
  ('low_stock_threshold_default', '20'),
  ('expiry_alert_days_before', '14,7'),
  ('business_name', 'Azza Frozen Food (DEV)'),
  ('is_seed_environment', 'true')
ON CONFLICT (key) DO NOTHING;

-- business_profile mirrors app_settings.business_name for the single-row
-- profile table (docs/03-ARCHITECTURE.md §4, docs/08-OPEN-DECISIONS.md #3).
INSERT INTO business_profile (business_name)
SELECT 'Azza Frozen Food (DEV)'
WHERE NOT EXISTS (SELECT 1 FROM business_profile);
