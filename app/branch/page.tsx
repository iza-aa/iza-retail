"use client";

import { useEffect, useState } from "react";
import { ShieldAlert, Wallet, Receipt, Package, ClipboardCheck } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatNumber } from "@/lib/format";

interface DashboardStats {
  omzetHariIni: number;
  transaksiHariIni: number;
  stokUnit: number;
  approvalPending: number;
}

// docs/05-UI-FLOWS.md §4 "Dashboard lokasi" + docs/05b-UI-SPEC.md §5 — KPI
// card grid scoped to this Kepala Cabang's own branch_id only (docs/06
// RBAC: "Kepala cabang/gudang hanya lihat scope lokasinya").
export default function BranchDashboardPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    if (!user || user.role !== "kepala_cabang" || !user.branch_id) return;

    async function load() {
      const supabase = createClient();
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const [salesRes, stockRes, approvalsRes] = await Promise.all([
        supabase
          .from("sales")
          .select("total_amount")
          .eq("branch_id", user!.branch_id!)
          .gte("created_at", todayStart.toISOString()),
        supabase
          .from("stock")
          .select("quantity")
          .eq("location_type", "branch")
          .eq("location_id", user!.branch_id!),
        supabase
          .from("write_offs")
          .select("id", { count: "exact", head: true })
          .eq("location_type", "branch")
          .eq("location_id", user!.branch_id!)
          .eq("status", "pending_approval"),
      ]);

      const sales = salesRes.data ?? [];
      const stock = stockRes.data ?? [];

      setStats({
        omzetHariIni: sales.reduce((sum, s) => sum + Number(s.total_amount), 0),
        transaksiHariIni: sales.length,
        stokUnit: stock.reduce((sum, s) => sum + Number(s.quantity), 0),
        approvalPending: approvalsRes.count ?? 0,
      });
    }

    load();
  }, [user]);

  return (
    <AppShell title="Dashboard Cabang">
      {!userLoading && user && user.role !== "kepala_cabang" ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlert />
            </EmptyMedia>
            <EmptyTitle>Tidak ada akses</EmptyTitle>
            <EmptyDescription>Halaman ini khusus untuk role Kepala Cabang.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : !stats ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-normal text-muted-foreground">
                Omzet Hari Ini
              </CardTitle>
              <Wallet className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-semibold">{formatIDR(stats.omzetHariIni)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-normal text-muted-foreground">
                Transaksi Hari Ini
              </CardTitle>
              <Receipt className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-semibold">
                {formatNumber(stats.transaksiHariIni)}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-normal text-muted-foreground">
                Stok Saat Ini
              </CardTitle>
              <Package className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-semibold">{formatNumber(stats.stokUnit)}</p>
              <p className="text-xs text-muted-foreground">unit di toko ini</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-normal text-muted-foreground">
                Approval Pending
              </CardTitle>
              <ClipboardCheck className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-semibold">
                {formatNumber(stats.approvalPending)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
