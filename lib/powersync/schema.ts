// PowerSync client-side (SQLite) schema for Azza Frozen Food.
//
// Covers every table that is actually synced to the device per
// powersync-sync-rules.yaml (global_master / branch_scoped / warehouse_scoped
// / user_notifications buckets). Field names mirror lib/types.ts exactly.
//
// Deliberately OMITTED:
//   - journal_entries / journal_lines: never synced (docs/09-POWERSYNC-CONFIG.md
//     §2 note) — server-only, queried online by the owner dashboard.
//   - users: not selected by any bucket_definitions query. The docs only sync
//     *derived*, user-scoped data (branch_id/warehouse_id-filtered rows,
//     notifications for request.user_id()) — never the `users` table itself.
//     GAP (see final report): this means offline devices can't resolve
//     e.g. cashier_id / performed_by / requested_by / reported_by /
//     received_by / approved_by into a staff display name while offline,
//     since there's no local `users` table to join against. Not something
//     this task should silently fix by inventing an unspecified bucket.
//
// Column typing convention (per PowerSync SQLite view layer):
//   text uuid/text/enum fields -> column.text
//   integer quantities         -> column.integer
//   numeric money/prices       -> column.real
//   booleans                   -> column.integer (SQLite 0/1 convention)
//   dates/timestamps (ISO)     -> column.text
//
// Note on PowerSync's implicit `id` column: every Table (V2 syntax) gets an
// implicit `id TEXT PRIMARY KEY` column that must NOT be declared here — it's
// added automatically. `chart_of_accounts` (PK `account_code`) and
// `app_settings` (PK `key`) don't have a natural `id` column in Postgres; see
// the discrepancy note in the final report re: aliasing those primary keys
// to `id` in the sync rules for this to work correctly.

import { column, Schema, Table } from "@powersync/web";

const products = new Table(
  {
    sku: column.text,
    name: column.text,
    category: column.text,
    barcode_manufacturer: column.text,
    unit: column.text,
    weight_grams: column.integer,
    price: column.real,
    bpom_number: column.text,
    bpom_expiry_date: column.text,
    is_active: column.integer,
    created_at: column.text,
    updated_at: column.text,
    updated_by: column.text,
  },
  {
    indexes: {
      sku: ["sku"],
      category: ["category"],
    },
  },
);

// PK in Postgres is `account_code`, not `id` — see discrepancy note above.
const chart_of_accounts = new Table(
  {
    account_code: column.text,
    account_name: column.text,
    account_type: column.text,
  },
  {
    indexes: {
      account_code: ["account_code"],
    },
  },
);

// Sync rule only selects id, name, is_active (subset of the full Branch shape).
const branches = new Table({
  name: column.text,
  is_active: column.integer,
});

// Sync rule only selects id, name, is_active (subset of the full Warehouse shape).
const warehouses = new Table({
  name: column.text,
  is_active: column.integer,
});

// PK in Postgres is `key`, not `id` — see discrepancy note above.
const app_settings = new Table({
  key: column.text,
  value: column.text,
});

const stock = new Table(
  {
    product_id: column.text,
    batch_id: column.text,
    location_type: column.text,
    location_id: column.text,
    quantity: column.integer,
    updated_at: column.text,
  },
  {
    indexes: {
      product: ["product_id"],
      location: ["location_type", "location_id"],
      batch: ["batch_id"],
    },
  },
);

const stock_movements = new Table(
  {
    type: column.text,
    product_id: column.text,
    batch_id: column.text,
    reference_type: column.text,
    reference_id: column.text,
    from_location_type: column.text,
    from_location_id: column.text,
    to_location_type: column.text,
    to_location_id: column.text,
    quantity: column.integer,
    performed_by: column.text,
    notes: column.text,
    created_at: column.text,
  },
  {
    indexes: {
      product: ["product_id"],
      reference: ["reference_type", "reference_id"],
      from_location: ["from_location_type", "from_location_id"],
      to_location: ["to_location_type", "to_location_id"],
    },
  },
);

const transfers = new Table(
  {
    product_id: column.text,
    from_location_type: column.text,
    from_location_id: column.text,
    to_location_type: column.text,
    to_location_id: column.text,
    requested_qty: column.integer,
    requested_by: column.text,
    approved_by: column.text,
    status: column.text,
    notes: column.text,
    created_at: column.text,
    approved_at: column.text,
  },
  {
    indexes: {
      status: ["status"],
      from_location: ["from_location_type", "from_location_id"],
      to_location: ["to_location_type", "to_location_id"],
    },
  },
);

const write_offs = new Table(
  {
    product_id: column.text,
    batch_id: column.text,
    location_type: column.text,
    location_id: column.text,
    quantity: column.integer,
    reason: column.text,
    estimated_loss_value: column.real,
    reported_by: column.text,
    approved_by: column.text,
    status: column.text,
    created_at: column.text,
    approved_at: column.text,
  },
  {
    indexes: {
      location: ["location_type", "location_id"],
      status: ["status"],
    },
  },
);

const batches = new Table(
  {
    product_id: column.text,
    batch_code: column.text,
    qr_payload: column.text,
    expiry_date: column.text,
    received_at_warehouse_id: column.text,
    received_by: column.text,
    received_qty: column.integer,
    purchase_price: column.real,
    created_at: column.text,
  },
  {
    indexes: {
      product: ["product_id"],
      warehouse: ["received_at_warehouse_id"],
      expiry: ["expiry_date"],
      batch_code: ["batch_code"],
    },
  },
);

const sales = new Table(
  {
    local_id: column.text,
    branch_id: column.text,
    cashier_id: column.text,
    payment_method: column.text,
    total_amount: column.real,
    created_at: column.text,
    synced_at: column.text,
  },
  {
    indexes: {
      branch: ["branch_id"],
      local_id: ["local_id"],
    },
  },
);

const sale_items = new Table(
  {
    sale_id: column.text,
    product_id: column.text,
    quantity: column.integer,
    unit_price: column.real,
    subtotal: column.real,
  },
  {
    indexes: {
      sale: ["sale_id"],
      product: ["product_id"],
    },
  },
);

const notifications = new Table(
  {
    type: column.text,
    recipient_user_id: column.text,
    channel: column.text,
    message: column.text,
    related_entity_type: column.text,
    related_entity_id: column.text,
    status: column.text,
    created_at: column.text,
    sent_at: column.text,
  },
  {
    indexes: {
      recipient: ["recipient_user_id"],
      status: ["status"],
    },
  },
);

export const AppSchema = new Schema({
  products,
  chart_of_accounts,
  branches,
  warehouses,
  app_settings,
  stock,
  stock_movements,
  transfers,
  write_offs,
  batches,
  sales,
  sale_items,
  notifications,
});

export type Database = (typeof AppSchema)["types"];
