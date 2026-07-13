// Domain types — mirrors docs/01-DATABASE-SCHEMA.md. Single source of truth for
// app code, Edge Functions (copy-compatible) and PowerSync schema mapping.

export type Role =
  | "owner"
  | "kepala_gudang"
  | "staf_gudang"
  | "kepala_cabang"
  | "kasir";

export type LocationType = "warehouse" | "branch";

export type PaymentMethod = "cash" | "edc" | "qris";

export type ApprovalStatus =
  | "pending_approval"
  | "approved"
  | "rejected"
  | "completed";

export type WriteOffReason = "expired" | "damaged" | "other";

export type StockMovementType =
  | "receipt"
  | "transfer"
  | "sale"
  | "write_off"
  | "adjustment";

export type ReferenceType = "sale" | "receipt" | "transfer" | "write_off";

export type JournalReferenceType =
  | "sale"
  | "receipt"
  | "transfer"
  | "write_off"
  | "opening_balance"
  | "payable_payment"
  | "stock_opname";

export type NotificationChannel = "whatsapp" | "in_app" | "both";

export type NotificationStatus = "pending" | "sent" | "failed" | "read";

export type NotificationType =
  | "write_off_approval"
  | "write_off_decided"
  | "transfer_approval"
  | "transfer_decided"
  | "low_stock"
  | "expiry_alert"
  | "stock_discrepancy"
  | "daily_summary";

export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";

export interface Branch {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Warehouse {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

export interface AppUser {
  id: string;
  name: string;
  phone: string | null;
  role: Role;
  branch_id: string | null;
  warehouse_id: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  barcode_manufacturer: string;
  unit: string;
  weight_grams: number;
  price: number;
  bpom_number: string;
  bpom_expiry_date: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
}

export interface Batch {
  id: string;
  product_id: string;
  batch_code: string;
  qr_payload: string;
  expiry_date: string;
  received_at_warehouse_id: string;
  received_by: string;
  received_qty: number;
  purchase_price: number;
  created_at: string;
}

export interface QrBatchPayload {
  type: "azza_batch_v1";
  batch_id: string;
  product_id: string;
  batch_code: string;
  expiry_date: string;
  warehouse_id: string;
  received_at: string;
}

export interface ChartOfAccount {
  account_code: string;
  account_name: string;
  account_type: AccountType;
}

export interface StockRow {
  id: string;
  product_id: string;
  batch_id: string;
  location_type: LocationType;
  location_id: string;
  quantity: number;
  updated_at: string;
}

export interface StockMovement {
  id: string;
  type: StockMovementType;
  product_id: string;
  batch_id: string;
  reference_type: ReferenceType | null;
  reference_id: string | null;
  from_location_type: LocationType | null;
  from_location_id: string | null;
  to_location_type: LocationType | null;
  to_location_id: string | null;
  quantity: number;
  performed_by: string;
  notes: string | null;
  created_at: string;
}

export interface Transfer {
  id: string;
  product_id: string;
  from_location_type: LocationType;
  from_location_id: string;
  to_location_type: LocationType;
  to_location_id: string;
  requested_qty: number;
  requested_by: string;
  approved_by: string | null;
  status: ApprovalStatus;
  notes: string | null;
  created_at: string;
  approved_at: string | null;
}

export interface WriteOff {
  id: string;
  product_id: string;
  batch_id: string;
  location_type: LocationType;
  location_id: string;
  quantity: number;
  reason: WriteOffReason;
  estimated_loss_value: number;
  reported_by: string;
  approved_by: string | null;
  status: ApprovalStatus;
  created_at: string;
  approved_at: string | null;
}

export interface Sale {
  id: string;
  local_id: string;
  branch_id: string;
  cashier_id: string;
  payment_method: PaymentMethod;
  total_amount: number;
  created_at: string;
  synced_at: string | null;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  product_id: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

export interface JournalEntry {
  id: string;
  entry_date: string;
  reference_type: JournalReferenceType;
  reference_id: string | null;
  description: string | null;
  branch_id: string | null;
  warehouse_id: string | null;
  created_at: string;
}

export interface JournalLine {
  id: string;
  journal_entry_id: string;
  account_code: string;
  debit: number;
  credit: number;
}

export interface AppNotification {
  id: string;
  type: NotificationType;
  recipient_user_id: string;
  channel: NotificationChannel;
  message: string;
  related_entity_type: string | null;
  related_entity_id: string | null;
  status: NotificationStatus;
  created_at: string;
  sent_at: string | null;
}

export interface AppSetting {
  key: string;
  value: string | null;
}

export interface StockOpname {
  id: string;
  location_type: LocationType;
  location_id: string;
  performed_by: string;
  notes: string | null;
  created_at: string;
}

export interface PayablePayment {
  id: string;
  amount: number;
  payment_account: "kas" | "bank";
  notes: string | null;
  paid_by: string;
  created_at: string;
}

export interface BusinessProfile {
  id: string;
  business_name: string;
  updated_at: string;
}

export interface FefoAllocation {
  batch_id: string;
  qty: number;
}

export interface FefoResult {
  allocations: FefoAllocation[];
  shortfall: number;
}

// app_settings well-known keys (docs/08-OPEN-DECISIONS.md, docs/03-ARCHITECTURE.md §4)
export const APP_SETTING_KEYS = {
  writeOffEscalationThreshold: "write_off_escalation_threshold",
  transferApprovalThresholdQty: "transfer_approval_threshold_qty",
  lowStockThresholdDefault: "low_stock_threshold_default",
  expiryAlertDaysBefore: "expiry_alert_days_before",
  businessName: "business_name",
  isSeedEnvironment: "is_seed_environment",
} as const;

export const CHART_OF_ACCOUNTS = {
  kas: "1000",
  bank: "1010",
  persediaanGudang: "1100",
  persediaanToko: "1110",
  utangUsaha: "2000",
  modalOwner: "3000",
  penjualan: "4000",
  hpp: "5000",
  bebanSusut: "5100",
} as const;
