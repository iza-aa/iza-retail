-- ============================================================================
-- 0002_rls.sql — Row Level Security policies
--
-- Source of truth: docs/06-ROLES-PERMISSIONS.md (matrix + example policy
-- pattern), docs/09-POWERSYNC-CONFIG.md §3 ("Tabel yang boleh diisi client
-- langsung"), docs/13-VALIDATION-RULES.md.
--
-- Design notes / deviations (see final report):
--  - The doc's example policy is an inline subquery on `users` via `auth.uid()`.
--    With ~15 tables needing the same scoping logic, this file wraps that exact
--    subquery in a few small SECURITY DEFINER helper functions (auth_role(),
--    auth_branch_id(), auth_warehouse_id(), auth_is_owner()) instead of
--    repeating the subquery dozens of times. Semantics are identical to the
--    doc's pattern; SECURITY DEFINER also avoids RLS-recursion issues when the
--    `users` table's own policies are evaluated. This is standard Supabase
--    practice for this exact scenario.
--  - `journal_entries` / `journal_lines`: SELECT for owner only, and
--    deliberately NO insert/update/delete policy for ANY role — writes only
--    ever happen via the service-role key from Edge Functions, which bypasses
--    RLS entirely. See comment above those tables below.
--  - `stock_movements`: NO insert policy for type IN ('sale','transfer',
--    'write_off') — service-role/Edge Function only (FEFO/stock validation is
--    race-condition prone across offline devices, per docs/09 §3). type =
--    'receipt' CAN be inserted directly by warehouse staff, scoped to their
--    own warehouse (additive, safe offline). Same client-writable treatment
--    for `batches`.
--  - `transfers` / `write_offs`: clients get SELECT (scoped) + INSERT
--    (scoped to their own location, submitter = auth.uid()). NO client UPDATE
--    policy at all — approve/reject transitions are handled exclusively by the
--    `/respond-approval` Edge Function under the service-role key. This is the
--    simpler of the two options offered in the task (vs. writing an RLS UPDATE
--    policy that tries to re-derive the same approve/reject authorization
--    logic); it also avoids two independent places (RLS + Edge Function) that
--    must agree on who's allowed to approve.
-- ============================================================================

-- ============================================================================
-- HELPER FUNCTIONS
-- ============================================================================

CREATE OR REPLACE FUNCTION auth_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT role FROM users WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION auth_branch_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT branch_id FROM users WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION auth_warehouse_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT warehouse_id FROM users WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION auth_is_owner() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE((SELECT role FROM users WHERE id = auth.uid()) = 'owner', false);
$$;

-- ============================================================================
-- ENABLE RLS EVERYWHERE
-- ============================================================================

ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE chart_of_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE write_offs ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_profile ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- users
-- ============================================================================

-- SELECT: owner sees all; everyone can see their own row; same-scope users
-- (kepala_gudang/staf_gudang see users in their warehouse, kepala_cabang/kasir
-- see users in their branch) — docs/01 "user hanya bisa lihat/edit data user
-- lain dalam scope yang sama".
DROP POLICY IF EXISTS users_select ON users;
CREATE POLICY users_select ON users FOR SELECT
USING (
  auth_is_owner()
  OR id = auth.uid()
  OR (auth_role() IN ('kepala_gudang', 'staf_gudang') AND warehouse_id IS NOT NULL AND warehouse_id = auth_warehouse_id())
  OR (auth_role() IN ('kepala_cabang', 'kasir') AND branch_id IS NOT NULL AND branch_id = auth_branch_id())
);

-- INSERT/DELETE: owner only (user provisioning is an owner-only admin action
-- per docs/06 matrix "Kelola user & role").
DROP POLICY IF EXISTS users_insert ON users;
CREATE POLICY users_insert ON users FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS users_delete ON users;
CREATE POLICY users_delete ON users FOR DELETE
USING (auth_is_owner());

-- UPDATE: owner can update anyone; a user can update their own row (e.g. name/
-- phone) but the trigger below blocks them from touching role/branch_id/
-- warehouse_id/is_active themselves.
DROP POLICY IF EXISTS users_update ON users;
CREATE POLICY users_update ON users FOR UPDATE
USING (auth_is_owner() OR id = auth.uid())
WITH CHECK (auth_is_owner() OR id = auth.uid());

-- A user cannot change their own role/branch_id/warehouse_id/is_active — only
-- owner can. RLS WITH CHECK can't cleanly compare OLD vs NEW columns, so this
-- invariant is enforced with a trigger instead. When auth.uid() IS NULL (i.e.
-- the service-role key, which already bypasses RLS entirely and is trusted
-- infrastructure — Edge Functions), the trigger is a no-op.
CREATE OR REPLACE FUNCTION prevent_privileged_self_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT auth_is_owner() THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Only owner can change role, branch_id, warehouse_id, or is_active';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_privileged_self_update ON users;
CREATE TRIGGER trg_prevent_privileged_self_update
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION prevent_privileged_self_update();

-- ============================================================================
-- branches / warehouses / products — master data
-- SELECT: all authenticated users (active-only for non-owner; owner sees all,
-- including inactive). INSERT/UPDATE: owner only. No client DELETE — retire
-- via is_active instead.
-- ============================================================================

DROP POLICY IF EXISTS branches_select ON branches;
CREATE POLICY branches_select ON branches FOR SELECT
USING (auth_is_owner() OR is_active = true);

DROP POLICY IF EXISTS branches_insert ON branches;
CREATE POLICY branches_insert ON branches FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS branches_update ON branches;
CREATE POLICY branches_update ON branches FOR UPDATE
USING (auth_is_owner()) WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS warehouses_select ON warehouses;
CREATE POLICY warehouses_select ON warehouses FOR SELECT
USING (auth_is_owner() OR is_active = true);

DROP POLICY IF EXISTS warehouses_insert ON warehouses;
CREATE POLICY warehouses_insert ON warehouses FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS warehouses_update ON warehouses;
CREATE POLICY warehouses_update ON warehouses FOR UPDATE
USING (auth_is_owner()) WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS products_select ON products;
CREATE POLICY products_select ON products FOR SELECT
USING (auth_is_owner() OR is_active = true);

DROP POLICY IF EXISTS products_insert ON products;
CREATE POLICY products_insert ON products FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS products_update ON products;
CREATE POLICY products_update ON products FOR UPDATE
USING (auth_is_owner()) WITH CHECK (auth_is_owner());

-- ============================================================================
-- chart_of_accounts — synced to every device (docs/09 global_master bucket),
-- read for all authenticated users; only owner maintains it.
-- ============================================================================

DROP POLICY IF EXISTS chart_of_accounts_select ON chart_of_accounts;
CREATE POLICY chart_of_accounts_select ON chart_of_accounts FOR SELECT
USING (true);

DROP POLICY IF EXISTS chart_of_accounts_insert ON chart_of_accounts;
CREATE POLICY chart_of_accounts_insert ON chart_of_accounts FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS chart_of_accounts_update ON chart_of_accounts;
CREATE POLICY chart_of_accounts_update ON chart_of_accounts FOR UPDATE
USING (auth_is_owner()) WITH CHECK (auth_is_owner());

-- ============================================================================
-- app_settings — SELECT by all (synced to every device), write only by owner.
-- ============================================================================

DROP POLICY IF EXISTS app_settings_select ON app_settings;
CREATE POLICY app_settings_select ON app_settings FOR SELECT
USING (true);

DROP POLICY IF EXISTS app_settings_insert ON app_settings;
CREATE POLICY app_settings_insert ON app_settings FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS app_settings_update ON app_settings;
CREATE POLICY app_settings_update ON app_settings FOR UPDATE
USING (auth_is_owner()) WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS app_settings_delete ON app_settings;
CREATE POLICY app_settings_delete ON app_settings FOR DELETE
USING (auth_is_owner());

-- ============================================================================
-- business_profile — same pattern as app_settings.
-- ============================================================================

DROP POLICY IF EXISTS business_profile_select ON business_profile;
CREATE POLICY business_profile_select ON business_profile FOR SELECT
USING (true);

DROP POLICY IF EXISTS business_profile_insert ON business_profile;
CREATE POLICY business_profile_insert ON business_profile FOR INSERT
WITH CHECK (auth_is_owner());

DROP POLICY IF EXISTS business_profile_update ON business_profile;
CREATE POLICY business_profile_update ON business_profile FOR UPDATE
USING (auth_is_owner()) WITH CHECK (auth_is_owner());

-- ============================================================================
-- stock — scoped SELECT per docs/06 example pattern. Client INSERT/UPDATE is
-- allowed ONLY for warehouse roles adjusting their own warehouse's stock,
-- which corresponds to the additive 'receipt' flow (docs/02 §1 step 5: client
-- increments `stock` locally as part of goods receipt, safe because it never
-- needs to read/allocate existing stock). Decrements from sale/transfer/
-- write_off are computed server-side (FEFO) and written with the service-role
-- key, which bypasses RLS — no client policy needed for that path.
-- ============================================================================

DROP POLICY IF EXISTS stock_select_scoped ON stock;
CREATE POLICY stock_select_scoped ON stock FOR SELECT
USING (
  auth_is_owner()
  OR (location_type = 'warehouse' AND location_id = auth_warehouse_id())
  OR (location_type = 'branch' AND location_id = auth_branch_id())
);

DROP POLICY IF EXISTS stock_insert_warehouse_receipt ON stock;
CREATE POLICY stock_insert_warehouse_receipt ON stock FOR INSERT
WITH CHECK (
  auth_is_owner()
  OR (auth_role() IN ('staf_gudang', 'kepala_gudang') AND location_type = 'warehouse' AND location_id = auth_warehouse_id())
);

DROP POLICY IF EXISTS stock_update_warehouse_receipt ON stock;
CREATE POLICY stock_update_warehouse_receipt ON stock FOR UPDATE
USING (
  auth_is_owner()
  OR (auth_role() IN ('staf_gudang', 'kepala_gudang') AND location_type = 'warehouse' AND location_id = auth_warehouse_id())
)
WITH CHECK (
  auth_is_owner()
  OR (auth_role() IN ('staf_gudang', 'kepala_gudang') AND location_type = 'warehouse' AND location_id = auth_warehouse_id())
);

-- ============================================================================
-- stock_movements — append-only audit trail. Scoped SELECT by from/to
-- location. INSERT only for type='receipt', by warehouse staff, scoped to
-- their own warehouse as the destination. No UPDATE/DELETE policy for anyone
-- (immutable log) — corrections happen via new offsetting 'adjustment' rows,
-- never by mutating history.
-- ============================================================================

DROP POLICY IF EXISTS stock_movements_select_scoped ON stock_movements;
CREATE POLICY stock_movements_select_scoped ON stock_movements FOR SELECT
USING (
  auth_is_owner()
  OR (from_location_type = 'warehouse' AND from_location_id = auth_warehouse_id())
  OR (to_location_type = 'warehouse' AND to_location_id = auth_warehouse_id())
  OR (from_location_type = 'branch' AND from_location_id = auth_branch_id())
  OR (to_location_type = 'branch' AND to_location_id = auth_branch_id())
);

DROP POLICY IF EXISTS stock_movements_insert_receipt ON stock_movements;
CREATE POLICY stock_movements_insert_receipt ON stock_movements FOR INSERT
WITH CHECK (
  type = 'receipt'
  AND to_location_type = 'warehouse'
  AND (
    auth_is_owner()
    OR (auth_role() IN ('staf_gudang', 'kepala_gudang') AND to_location_id = auth_warehouse_id())
  )
);

-- ============================================================================
-- batches — client-writable by warehouse roles (goods receipt), scoped to
-- their own warehouse. No client UPDATE (batch_code conflict correction is
-- done server-side by /sync-batch-receipt using the service-role key).
-- ============================================================================

DROP POLICY IF EXISTS batches_select_scoped ON batches;
CREATE POLICY batches_select_scoped ON batches FOR SELECT
USING (
  auth_is_owner()
  OR received_at_warehouse_id = auth_warehouse_id()
  OR EXISTS (
    SELECT 1 FROM stock s
    WHERE s.batch_id = batches.id
      AND (
        (s.location_type = 'warehouse' AND s.location_id = auth_warehouse_id())
        OR (s.location_type = 'branch' AND s.location_id = auth_branch_id())
      )
  )
);

DROP POLICY IF EXISTS batches_insert_warehouse ON batches;
CREATE POLICY batches_insert_warehouse ON batches FOR INSERT
WITH CHECK (
  auth_is_owner()
  OR (auth_role() IN ('staf_gudang', 'kepala_gudang') AND received_at_warehouse_id = auth_warehouse_id())
);

-- ============================================================================
-- transfers — scoped SELECT (either endpoint matches user's location).
-- INSERT by warehouse roles at the source location, submitter must be self.
-- No client UPDATE policy — see file header for rationale.
-- ============================================================================

DROP POLICY IF EXISTS transfers_select_scoped ON transfers;
CREATE POLICY transfers_select_scoped ON transfers FOR SELECT
USING (
  auth_is_owner()
  OR (from_location_type = 'warehouse' AND from_location_id = auth_warehouse_id())
  OR (to_location_type = 'warehouse' AND to_location_id = auth_warehouse_id())
  OR (from_location_type = 'branch' AND from_location_id = auth_branch_id())
  OR (to_location_type = 'branch' AND to_location_id = auth_branch_id())
);

DROP POLICY IF EXISTS transfers_insert_scoped ON transfers;
CREATE POLICY transfers_insert_scoped ON transfers FOR INSERT
WITH CHECK (
  requested_by = auth.uid()
  AND (
    auth_is_owner()
    OR (
      auth_role() IN ('staf_gudang', 'kepala_gudang')
      AND from_location_type = 'warehouse'
      AND from_location_id = auth_warehouse_id()
    )
  )
);

-- ============================================================================
-- write_offs — scoped SELECT by location. INSERT by any warehouse or branch
-- role, scoped to their own location, reporter must be self. No client UPDATE
-- policy — approve/reject only via /respond-approval Edge Function.
-- ============================================================================

DROP POLICY IF EXISTS write_offs_select_scoped ON write_offs;
CREATE POLICY write_offs_select_scoped ON write_offs FOR SELECT
USING (
  auth_is_owner()
  OR (location_type = 'warehouse' AND location_id = auth_warehouse_id())
  OR (location_type = 'branch' AND location_id = auth_branch_id())
);

DROP POLICY IF EXISTS write_offs_insert_scoped ON write_offs;
CREATE POLICY write_offs_insert_scoped ON write_offs FOR INSERT
WITH CHECK (
  reported_by = auth.uid()
  AND (
    auth_is_owner()
    OR (auth_role() IN ('staf_gudang', 'kepala_gudang') AND location_type = 'warehouse' AND location_id = auth_warehouse_id())
    OR (auth_role() IN ('kepala_cabang', 'kasir') AND location_type = 'branch' AND location_id = auth_branch_id())
  )
);

-- ============================================================================
-- sales / sale_items — scoped to the cashier's/branch head's own branch.
-- No client UPDATE/DELETE — a completed sale is immutable (synced_at is set
-- server-side by the /sync-sale Edge Function, which uses the service-role key
-- and therefore bypasses RLS regardless).
-- ============================================================================

DROP POLICY IF EXISTS sales_select_scoped ON sales;
CREATE POLICY sales_select_scoped ON sales FOR SELECT
USING (auth_is_owner() OR branch_id = auth_branch_id());

DROP POLICY IF EXISTS sales_insert_scoped ON sales;
CREATE POLICY sales_insert_scoped ON sales FOR INSERT
WITH CHECK (
  cashier_id = auth.uid()
  AND auth_role() IN ('kasir', 'kepala_cabang')
  AND branch_id = auth_branch_id()
);

DROP POLICY IF EXISTS sale_items_select_scoped ON sale_items;
CREATE POLICY sale_items_select_scoped ON sale_items FOR SELECT
USING (
  auth_is_owner()
  OR EXISTS (SELECT 1 FROM sales s WHERE s.id = sale_items.sale_id AND s.branch_id = auth_branch_id())
);

DROP POLICY IF EXISTS sale_items_insert_scoped ON sale_items;
CREATE POLICY sale_items_insert_scoped ON sale_items FOR INSERT
WITH CHECK (
  auth_role() IN ('kasir', 'kepala_cabang')
  AND EXISTS (SELECT 1 FROM sales s WHERE s.id = sale_items.sale_id AND s.branch_id = auth_branch_id())
);

-- ============================================================================
-- journal_entries / journal_lines — readable by owner only. NO INSERT/UPDATE/
-- DELETE policy for ANY client role, by design: these rows are written
-- exclusively by Edge Functions using the service-role key (which bypasses
-- RLS entirely), never by a client directly — see docs/06-ROLES-PERMISSIONS.md
-- "HANYA bisa ditulis lewat Edge Function" and docs/01-DATABASE-SCHEMA.md.
-- Because RLS defaults to deny when no policy matches an operation, simply
-- omitting write policies here is sufficient to block all client writes.
-- ============================================================================

DROP POLICY IF EXISTS journal_entries_select_owner ON journal_entries;
CREATE POLICY journal_entries_select_owner ON journal_entries FOR SELECT
USING (auth_is_owner());

DROP POLICY IF EXISTS journal_lines_select_owner ON journal_lines;
CREATE POLICY journal_lines_select_owner ON journal_lines FOR SELECT
USING (auth_is_owner());

-- ============================================================================
-- notifications — recipient reads/updates (e.g. marks read) their own rows;
-- owner sees all. No client INSERT/DELETE — notifications are generated
-- server-side (triggers/Edge Functions) only.
-- ============================================================================

DROP POLICY IF EXISTS notifications_select_scoped ON notifications;
CREATE POLICY notifications_select_scoped ON notifications FOR SELECT
USING (auth_is_owner() OR recipient_user_id = auth.uid());

DROP POLICY IF EXISTS notifications_update_own ON notifications;
CREATE POLICY notifications_update_own ON notifications FOR UPDATE
USING (auth_is_owner() OR recipient_user_id = auth.uid())
WITH CHECK (auth_is_owner() OR recipient_user_id = auth.uid());
