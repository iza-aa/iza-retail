import type { Role } from "@/lib/types";
import {
  LayoutDashboard,
  ShoppingCart,
  PackagePlus,
  ArrowLeftRight,
  ClipboardList,
  Trash2,
  CheckSquare,
  Building2,
  Users,
  Package,
  Settings,
  FileBarChart,
  Bell,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

// docs/05-UI-FLOWS.md — menu difilter per role, docs/06-ROLES-PERMISSIONS.md matrix.
export const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  kasir: [
    { label: "Kasir", href: "/pos", icon: ShoppingCart },
    { label: "Riwayat Hari Ini", href: "/pos/history", icon: ClipboardList },
    { label: "Lapor Write-off", href: "/pos/write-off", icon: Trash2 },
    { label: "Notifikasi", href: "/notifications", icon: Bell },
  ],
  staf_gudang: [
    { label: "Dashboard", href: "/warehouse", icon: LayoutDashboard },
    { label: "Terima Barang", href: "/warehouse/receipt", icon: PackagePlus },
    { label: "Put-away", href: "/warehouse/putaway", icon: Package },
    { label: "Stok Opname", href: "/warehouse/stock-opname", icon: ClipboardList },
    { label: "Picking / Transfer", href: "/warehouse/transfer", icon: ArrowLeftRight },
    { label: "Write-off", href: "/warehouse/write-off", icon: Trash2 },
    { label: "Notifikasi", href: "/notifications", icon: Bell },
  ],
  kepala_gudang: [
    { label: "Dashboard", href: "/warehouse", icon: LayoutDashboard },
    { label: "Terima Barang", href: "/warehouse/receipt", icon: PackagePlus },
    { label: "Put-away", href: "/warehouse/putaway", icon: Package },
    { label: "Stok Opname", href: "/warehouse/stock-opname", icon: ClipboardList },
    { label: "Picking / Transfer", href: "/warehouse/transfer", icon: ArrowLeftRight },
    { label: "Write-off", href: "/warehouse/write-off", icon: Trash2 },
    { label: "Approval", href: "/warehouse/approvals", icon: CheckSquare },
    { label: "Notifikasi", href: "/notifications", icon: Bell },
  ],
  kepala_cabang: [
    { label: "Dashboard", href: "/branch", icon: LayoutDashboard },
    { label: "Approval", href: "/branch/approvals", icon: CheckSquare },
    { label: "Request Restock", href: "/branch/restock", icon: PackagePlus },
    { label: "Notifikasi", href: "/notifications", icon: Bell },
  ],
  owner: [
    { label: "Dashboard", href: "/owner", icon: LayoutDashboard },
    { label: "Laporan Keuangan", href: "/owner/reports", icon: FileBarChart },
    { label: "Utang Usaha", href: "/owner/payables", icon: Wallet },
    { label: "Approval", href: "/owner/approvals", icon: CheckSquare },
    { label: "Toko & Gudang", href: "/owner/locations", icon: Building2 },
    { label: "Pengguna", href: "/owner/users", icon: Users },
    { label: "Produk", href: "/owner/products", icon: Package },
    { label: "Pengaturan", href: "/owner/settings", icon: Settings },
    { label: "Notifikasi", href: "/notifications", icon: Bell },
  ],
};
