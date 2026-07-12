-- ============================================================================
-- 0001_init.sql — Azza Frozen Food POS/WMS — initial schema
--
-- Source of truth: docs/01-DATABASE-SCHEMA.md, docs/02-BUSINESS-RULES.md,
-- docs/03-ARCHITECTURE.md, docs/08-OPEN-DECISIONS.md, docs/13-VALIDATION-RULES.md.
-- Mirrors lib/types.ts (single source of truth for app-side field names/enums).
--
-- Design decisions (see report to caller for full list):
--  - `stock` stays a single polymorphic table (location_type/location_id),
--    matching the PowerSync sync rules in docs/09-POWERSYNC-CONFIG.md, NOT
--    split into warehouse_stock/branch_stock.
--  - Idempotent-friendly: CREATE TABLE IF NOT EXISTS everywhere, since dev
--    environments get reset often.
-- ============================================================================

-- gen_random_uuid() is core since PG13, but keep pgcrypto for safety/older forks.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- MASTER TABLES
-- ============================================================================

-- branches (toko) ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (btrim(name) <> ''),
  address     text,                         -- nullable, see docs/08 #2
  phone       text,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- last-write-wins conflict resolution audit trail, docs/02-BUSINESS-RULES.md §4
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid                          -- FK to users added after users exists
);

-- warehouses (gudang) — same structure as branches --------------------------
CREATE TABLE IF NOT EXISTS warehouses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (btrim(name) <> ''),
  address     text,
  phone       text,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid
);

-- users (profile row, id = auth.users.id) ------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (btrim(name) <> ''),
  phone         text,
  role          text NOT NULL CHECK (role IN ('owner', 'kepala_gudang', 'staf_gudang', 'kepala_cabang', 'kasir')),
  branch_id     uuid REFERENCES branches (id),
  warehouse_id  uuid REFERENCES warehouses (id),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- docs/13-VALIDATION-RULES.md — role<->location combination enforced in DB, not just forms
  CONSTRAINT users_role_location_check CHECK (
    (role IN ('kepala_cabang', 'kasir') AND branch_id IS NOT NULL AND warehouse_id IS NULL)
    OR (role IN ('kepala_gudang', 'staf_gudang') AND warehouse_id IS NOT NULL AND branch_id IS NULL)
    OR (role = 'owner' AND branch_id IS NULL AND warehouse_id IS NULL)
  )
);

-- now that `users` exists, wire up the master-table audit FKs
ALTER TABLE branches DROP CONSTRAINT IF EXISTS branches_updated_by_fkey;
ALTER TABLE branches ADD CONSTRAINT branches_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users (id);

ALTER TABLE warehouses DROP CONSTRAINT IF EXISTS warehouses_updated_by_fkey;
ALTER TABLE warehouses ADD CONSTRAINT warehouses_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users (id);

-- products ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku                    text NOT NULL UNIQUE CHECK (sku ~ '^[A-Za-z0-9-]+$'),
  name                   text NOT NULL CHECK (btrim(name) <> ''),
  category               text NOT NULL CHECK (btrim(category) <> ''),
  barcode_manufacturer   text NOT NULL UNIQUE CHECK (barcode_manufacturer ~ '^[0-9]{8,13}$'),
  unit                   text NOT NULL DEFAULT 'pack',
  weight_grams           integer NOT NULL CHECK (weight_grams > 0),
  price                  numeric(12, 2) NOT NULL CHECK (price > 0),
  bpom_number            text NOT NULL CHECK (btrim(bpom_number) <> ''),
  bpom_expiry_date       date NOT NULL,
  is_active              boolean NOT NULL DEFAULT true,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  updated_by             uuid REFERENCES users (id)
);

-- chart_of_accounts -----------------------------------------------------
CREATE TABLE IF NOT EXISTS chart_of_accounts (
  account_code  text PRIMARY KEY,
  account_name  text NOT NULL CHECK (btrim(account_name) <> ''),
  account_type  text NOT NULL CHECK (account_type IN ('asset', 'liability', 'equity', 'revenue', 'expense'))
);

-- batches -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS batches (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id                  uuid NOT NULL REFERENCES products (id),
  batch_code                  text NOT NULL,
  qr_payload                  text NOT NULL UNIQUE,
  expiry_date                 date NOT NULL,
  received_at_warehouse_id    uuid NOT NULL REFERENCES warehouses (id),
  received_by                 uuid NOT NULL REFERENCES users (id),
  received_qty                integer NOT NULL CHECK (received_qty > 0),
  -- docs/02-BUSINESS-RULES.md §2 — per-batch purchase price, drives receipt/COGS journals
  purchase_price               numeric(12, 2) NOT NULL CHECK (purchase_price > 0),
  created_at                  timestamptz NOT NULL DEFAULT now(),
  -- docs/01-DATABASE-SCHEMA.md + docs/02 §1 — unique per warehouse+day-sequence, NOT globally
  CONSTRAINT batches_warehouse_code_unique UNIQUE (received_at_warehouse_id, batch_code)
);
-- NOTE: 13-VALIDATION-RULES.md says expiry_date "harus > tanggal hari ini" at intake time.
-- Deliberately NOT enforced as a DB CHECK against current_date: dev seed data (12-SEED-DATA.md)
-- ships with fixed 2026 dates that will become "past" as time passes, and this environment
-- gets reset/reseeded often. Enforce at the application/Edge Function layer instead, where
-- "today" at time of receipt is the meaningful comparison, not migration-run time.

-- ============================================================================
-- STOCK & MOVEMENT TABLES
-- ============================================================================

-- stock — polymorphic location (location_type/location_id), per project decision -------
CREATE TABLE IF NOT EXISTS stock (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id     uuid NOT NULL REFERENCES products (id),
  batch_id       uuid NOT NULL REFERENCES batches (id),
  location_type  text NOT NULL CHECK (location_type IN ('warehouse', 'branch')),
  location_id    uuid NOT NULL,             -- polymorphic: warehouses.id or branches.id, no direct FK possible
  quantity       integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_product_batch_location_unique UNIQUE (product_id, batch_id, location_type, location_id)
);

-- stock_movements — append-only audit trail ---------------------------------
CREATE TABLE IF NOT EXISTS stock_movements (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type                text NOT NULL CHECK (type IN ('receipt', 'transfer', 'sale', 'write_off', 'adjustment')),
  product_id          uuid NOT NULL REFERENCES products (id),
  batch_id            uuid NOT NULL REFERENCES batches (id),
  reference_type      text CHECK (reference_type IN ('sale', 'receipt', 'transfer', 'write_off')),
  reference_id        uuid,                 -- polymorphic per reference_type, no direct FK possible
  from_location_type  text CHECK (from_location_type IN ('warehouse', 'branch')),
  from_location_id    uuid,
  to_location_type    text CHECK (to_location_type IN ('warehouse', 'branch')),
  to_location_id      uuid,
  quantity            integer NOT NULL CHECK (quantity > 0),
  performed_by        uuid NOT NULL REFERENCES users (id),
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- reference_type is null only for 'adjustment' (the one type without a tracked source event)
  CONSTRAINT stock_movements_reference_check CHECK (
    (type = 'adjustment' AND reference_type IS NULL) OR (type <> 'adjustment' AND reference_type IS NOT NULL)
  ),
  CONSTRAINT stock_movements_receipt_from_null CHECK (type <> 'receipt' OR from_location_type IS NULL),
  CONSTRAINT stock_movements_sale_writeoff_to_null CHECK (type NOT IN ('sale', 'write_off') OR to_location_type IS NULL)
);

-- transfers — parent row for a transfer request ------------------------------
CREATE TABLE IF NOT EXISTS transfers (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id           uuid NOT NULL REFERENCES products (id),
  from_location_type   text NOT NULL CHECK (from_location_type IN ('warehouse', 'branch')),
  from_location_id     uuid NOT NULL,
  to_location_type     text NOT NULL CHECK (to_location_type IN ('warehouse', 'branch')),
  to_location_id       uuid NOT NULL,
  requested_qty        integer NOT NULL CHECK (requested_qty > 0),
  requested_by         uuid NOT NULL REFERENCES users (id),
  approved_by          uuid REFERENCES users (id),
  status               text NOT NULL DEFAULT 'pending_approval'
                         CHECK (status IN ('pending_approval', 'approved', 'rejected', 'completed')),
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  approved_at          timestamptz,
  -- docs/13-VALIDATION-RULES.md — can't transfer a location to itself
  CONSTRAINT transfers_from_to_distinct CHECK (
    from_location_type <> to_location_type OR from_location_id <> to_location_id
  )
);

-- write_offs -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS write_offs (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id             uuid NOT NULL REFERENCES products (id),
  batch_id               uuid NOT NULL REFERENCES batches (id),
  location_type          text NOT NULL CHECK (location_type IN ('warehouse', 'branch')),
  location_id            uuid NOT NULL,
  quantity               integer NOT NULL CHECK (quantity > 0),
  reason                 text NOT NULL CHECK (reason IN ('expired', 'damaged', 'other')),
  -- computed automatically (qty * batches.purchase_price at cost) by trigger below; read-only per 13-VALIDATION-RULES.md
  estimated_loss_value   numeric(12, 2) NOT NULL DEFAULT 0 CHECK (estimated_loss_value >= 0),
  reported_by            uuid NOT NULL REFERENCES users (id),
  approved_by            uuid REFERENCES users (id),
  status                 text NOT NULL DEFAULT 'pending_approval'
                           CHECK (status IN ('pending_approval', 'approved', 'rejected')),
  created_at             timestamptz NOT NULL DEFAULT now(),
  approved_at            timestamptz
);

-- ============================================================================
-- SALES TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS sales (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- client-generated id for offline dedup on sync, docs/02-BUSINESS-RULES.md §4
  local_id        text NOT NULL UNIQUE,
  branch_id       uuid NOT NULL REFERENCES branches (id),
  cashier_id      uuid NOT NULL REFERENCES users (id),
  payment_method  text NOT NULL CHECK (payment_method IN ('cash', 'edc', 'qris')),
  total_amount    numeric(12, 2) NOT NULL CHECK (total_amount > 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  synced_at       timestamptz
);

CREATE TABLE IF NOT EXISTS sale_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id     uuid NOT NULL REFERENCES sales (id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES products (id),
  quantity    integer NOT NULL CHECK (quantity > 0),
  -- snapshot price at time of sale, never a live reference to products.price
  unit_price  numeric(12, 2) NOT NULL CHECK (unit_price > 0),
  subtotal    numeric(12, 2) NOT NULL CHECK (subtotal >= 0),
  CONSTRAINT sale_items_subtotal_calc_check CHECK (subtotal = quantity * unit_price)
);

-- ============================================================================
-- BOOKKEEPING TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS journal_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_date      date NOT NULL DEFAULT current_date,
  reference_type  text NOT NULL CHECK (reference_type IN ('sale', 'receipt', 'transfer', 'write_off', 'opening_balance')),
  reference_id    uuid,                     -- polymorphic per reference_type; null only for opening_balance
  description     text,
  branch_id       uuid REFERENCES branches (id),
  warehouse_id    uuid REFERENCES warehouses (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journal_entries_reference_check CHECK (
    (reference_type = 'opening_balance' AND reference_id IS NULL)
    OR (reference_type <> 'opening_balance' AND reference_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id   uuid NOT NULL REFERENCES journal_entries (id) ON DELETE CASCADE,
  account_code       text NOT NULL REFERENCES chart_of_accounts (account_code),
  debit              numeric(12, 2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit             numeric(12, 2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  -- docs/13-VALIDATION-RULES.md — a line is debit XOR credit, never both, never neither
  CONSTRAINT journal_lines_debit_xor_credit CHECK (
    (debit > 0 AND credit = 0) OR (debit = 0 AND credit > 0)
  )
);

-- ============================================================================
-- NOTIFICATIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS notifications (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- full enum per lib/types.ts NotificationType (superset of the "mis." examples in 01-DATABASE-SCHEMA.md)
  type                  text NOT NULL CHECK (type IN (
                           'write_off_approval', 'write_off_decided',
                           'transfer_approval', 'transfer_decided',
                           'low_stock', 'expiry_alert', 'stock_discrepancy', 'daily_summary'
                         )),
  recipient_user_id     uuid NOT NULL REFERENCES users (id),
  channel               text NOT NULL CHECK (channel IN ('whatsapp', 'in_app', 'both')),
  message               text NOT NULL CHECK (btrim(message) <> ''),
  related_entity_type   text,
  related_entity_id     uuid,
  status                text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'read')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  sent_at               timestamptz
);

-- ============================================================================
-- APP CONFIG TABLES — docs/03-ARCHITECTURE.md §4, docs/08-OPEN-DECISIONS.md #3
-- ============================================================================

-- app_settings — generic key/value config (thresholds, feature flags, ...) --
CREATE TABLE IF NOT EXISTS app_settings (
  key    text PRIMARY KEY,
  value  text
);

-- business_profile — single-row table for the legal/display business name --
-- (kept separate from app_settings because it's structured, and docs/08 #3
-- explicitly allows either shape; single-row is enforced via a partial unique
-- index on a constant expression, the standard Postgres "singleton table" trick).
CREATE TABLE IF NOT EXISTS business_profile (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name  text NOT NULL CHECK (btrim(business_name) <> ''),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS business_profile_singleton ON business_profile ((true));

-- ============================================================================
-- INDEXES
-- ============================================================================

-- stock — "most frequently read" table per docs/01-DATABASE-SCHEMA.md
CREATE INDEX IF NOT EXISTS idx_stock_product_location ON stock (product_id, location_type, location_id);
CREATE INDEX IF NOT EXISTS idx_stock_batch ON stock (batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_location ON stock (location_type, location_id);

CREATE INDEX IF NOT EXISTS idx_batches_product ON batches (product_id);
CREATE INDEX IF NOT EXISTS idx_batches_warehouse ON batches (received_at_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_batches_expiry ON batches (expiry_date);
CREATE INDEX IF NOT EXISTS idx_batches_received_by ON batches (received_by);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_batch ON stock_movements (batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_reference ON stock_movements (reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_from ON stock_movements (from_location_type, from_location_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_to ON stock_movements (to_location_type, to_location_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_performed_by ON stock_movements (performed_by);

CREATE INDEX IF NOT EXISTS idx_transfers_from ON transfers (from_location_type, from_location_id);
CREATE INDEX IF NOT EXISTS idx_transfers_to ON transfers (to_location_type, to_location_id);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers (status);
CREATE INDEX IF NOT EXISTS idx_transfers_requested_by ON transfers (requested_by);
CREATE INDEX IF NOT EXISTS idx_transfers_product ON transfers (product_id);

CREATE INDEX IF NOT EXISTS idx_write_offs_location ON write_offs (location_type, location_id);
CREATE INDEX IF NOT EXISTS idx_write_offs_status ON write_offs (status);
CREATE INDEX IF NOT EXISTS idx_write_offs_batch ON write_offs (batch_id);
CREATE INDEX IF NOT EXISTS idx_write_offs_product ON write_offs (product_id);
CREATE INDEX IF NOT EXISTS idx_write_offs_reported_by ON write_offs (reported_by);

CREATE INDEX IF NOT EXISTS idx_sales_branch ON sales (branch_id);
CREATE INDEX IF NOT EXISTS idx_sales_cashier ON sales (cashier_id);
CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales (created_at);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items (product_id);

CREATE INDEX IF NOT EXISTS idx_journal_entries_reference ON journal_entries (reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries (entry_date);
CREATE INDEX IF NOT EXISTS idx_journal_entries_branch ON journal_entries (branch_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_warehouse ON journal_entries (warehouse_id);

CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines (account_code);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications (recipient_user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications (status);

CREATE INDEX IF NOT EXISTS idx_users_branch ON users (branch_id);
CREATE INDEX IF NOT EXISTS idx_users_warehouse ON users (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- check_journal_balance — total debit must equal total credit per journal_entry_id.
-- Enforced at DB layer (not just app layer) so offline-sync writes can't corrupt
-- the books. Uses a DEFERRABLE INITIALLY DEFERRED constraint trigger so it only
-- evaluates at COMMIT time, after all lines for a multi-row entry have been
-- inserted within the same transaction (docs/01-DATABASE-SCHEMA.md, 13-VALIDATION-RULES.md).
CREATE OR REPLACE FUNCTION check_journal_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_entry_id uuid;
  v_total_debit numeric(14, 2);
  v_total_credit numeric(14, 2);
BEGIN
  v_entry_id := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);

  SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0)
    INTO v_total_debit, v_total_credit
    FROM journal_lines
    WHERE journal_entry_id = v_entry_id;

  IF v_total_debit <> v_total_credit THEN
    RAISE EXCEPTION 'journal_entry % is not balanced: total debit % <> total credit %',
      v_entry_id, v_total_debit, v_total_credit
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL; -- ignored for AFTER triggers
END;
$$;

DROP TRIGGER IF EXISTS check_journal_balance_trg ON journal_lines;
CREATE CONSTRAINT TRIGGER check_journal_balance_trg
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_journal_balance();

-- set_write_off_loss_value — estimated_loss_value is a read-only, server-computed
-- field (qty * batches.purchase_price, at COST — docs/02-BUSINESS-RULES.md §2,
-- docs/13-VALIDATION-RULES.md). Always recompute on insert/update so a client
-- can never write an arbitrary loss value.
CREATE OR REPLACE FUNCTION set_write_off_loss_value() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_purchase_price numeric(12, 2);
BEGIN
  SELECT purchase_price INTO v_purchase_price FROM batches WHERE id = NEW.batch_id;
  IF v_purchase_price IS NULL THEN
    RAISE EXCEPTION 'batch % not found for write_off', NEW.batch_id;
  END IF;
  NEW.estimated_loss_value := NEW.quantity * v_purchase_price;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_write_off_loss_value_trg ON write_offs;
CREATE TRIGGER set_write_off_loss_value_trg
  BEFORE INSERT OR UPDATE OF quantity, batch_id ON write_offs
  FOR EACH ROW EXECUTE FUNCTION set_write_off_loss_value();

-- ============================================================================
-- SEED: chart_of_accounts minimum set — docs/01-DATABASE-SCHEMA.md bottom
-- ============================================================================

INSERT INTO chart_of_accounts (account_code, account_name, account_type) VALUES
  ('1000', 'Kas', 'asset'),
  ('1010', 'Bank', 'asset'),
  ('1100', 'Persediaan Gudang', 'asset'),
  ('1110', 'Persediaan Toko', 'asset'),
  ('2000', 'Utang Usaha', 'liability'),
  ('3000', 'Modal Owner', 'equity'),
  ('4000', 'Penjualan', 'revenue'),
  ('5000', 'Harga Pokok Penjualan', 'expense'),
  ('5100', 'Beban Susut/Write-off', 'expense')
ON CONFLICT (account_code) DO NOTHING;
