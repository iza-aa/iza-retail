-- 0003_opening_balance_and_payables.sql
--
-- Adds the two source tables needed so journal_entries can reference a real
-- row for two previously-unbuilt flows (docs/08-OPEN-DECISIONS.md checklist
-- item "Saldo awal (opening balance)" + the accounts-payable payment gap
-- noted alongside it): opening balance (equity) and payable payments.
-- Both tables are written only by their Edge Function (service role) —
-- mirrors the write_offs/transfers pattern (client can SELECT its own
-- scope, INSERT/UPDATE stay server-only).

CREATE TABLE IF NOT EXISTS stock_opnames (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_type text NOT NULL CHECK (location_type IN ('warehouse', 'branch')),
  location_id   uuid NOT NULL,
  performed_by  uuid NOT NULL REFERENCES users (id),
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payable_payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amount          numeric(12, 2) NOT NULL CHECK (amount > 0),
  payment_account text NOT NULL CHECK (payment_account IN ('kas', 'bank')),
  notes           text,
  paid_by         uuid NOT NULL REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- journal_entries.reference_type gains two values. Postgres auto-names an
-- inline column CHECK "<table>_<column>_check" — drop and re-add under that
-- name (matches how 0001_init.sql declared it).
ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_reference_type_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_reference_type_check
  CHECK (reference_type IN ('sale', 'receipt', 'transfer', 'write_off', 'opening_balance', 'payable_payment', 'stock_opname'));

ALTER TABLE stock_opnames ENABLE ROW LEVEL SECURITY;
ALTER TABLE payable_payments ENABLE ROW LEVEL SECURITY;

-- Same scoping rule as stock_movements: owner sees all, warehouse/branch
-- roles see opnames for their own location.
DROP POLICY IF EXISTS stock_opnames_select_scoped ON stock_opnames;
CREATE POLICY stock_opnames_select_scoped ON stock_opnames FOR SELECT
USING (
  auth_is_owner()
  OR (location_type = 'warehouse' AND location_id = auth_warehouse_id())
  OR (location_type = 'branch' AND location_id = auth_branch_id())
);

-- Payables are bookkeeping — owner-only, same as journal_entries/journal_lines.
DROP POLICY IF EXISTS payable_payments_select_owner ON payable_payments;
CREATE POLICY payable_payments_select_owner ON payable_payments FOR SELECT
USING (auth_is_owner());
