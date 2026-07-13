"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ShieldAlert,
  Wallet,
  Receipt,
  Warehouse as WarehouseIcon,
  AlertTriangle,
} from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatNumber } from "@/lib/format";
import type { AppNotification, Branch, Warehouse } from "@/lib/types";

interface DailyOmzet {
  date: string;
  label: string;
  omzet: number;
}

const chartConfig: ChartConfig = {
  omzet: { label: "Omzet", color: "var(--chart-1)" },
};

const ALERT_TYPES = ["low_stock", "expiry_alert", "stock_discrepancy"] as const;
const ALERT_LABEL: Record<string, string> = {
  low_stock: "Stok Rendah",
  expiry_alert: "Mendekati Kadaluarsa",
  stock_discrepancy: "Selisih Stok (Discrepancy)",
};
// Distinct severity per alert type instead of a flat default/destructive
// split: expiry is the most urgent (product turns into an actual write-off
// loss if not acted on), low stock is an ongoing watch-item, discrepancy is
// "needs investigation" rather than already-bad news.
const ALERT_VARIANT: Record<string, "warning" | "destructive" | "info"> = {
  low_stock: "warning",
  expiry_alert: "destructive",
  stock_discrepancy: "info",
};

// docs/05-UI-FLOWS.md §5 "Ringkasan konsolidasi" + docs/05b-UI-SPEC.md §6 +
// docs/11-ACCEPTANCE-CRITERIA.md "Dashboard Owner". Owner sees everything
// (docs/06-ROLES-PERMISSIONS.md), so nothing here is scoped to a single
// branch_id/warehouse_id unless the user picks a location tab below.
export default function OwnerDashboardPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [loading, setLoading] = useState(true);

  const [omzetHariIni, setOmzetHariIni] = useState(0);
  const [transaksiHariIni, setTransaksiHariIni] = useState(0);
  const [nilaiStok, setNilaiStok] = useState(0);
  const [chartData, setChartData] = useState<DailyOmzet[]>([]);
  const [alerts, setAlerts] = useState<AppNotification[]>([]);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [branchStats, setBranchStats] = useState<Record<string, { omzet: number; transaksi: number }>>({});
  const [warehouseStats, setWarehouseStats] = useState<Record<string, { nilaiStok: number; jumlahProduk: number }>>({});

  useEffect(() => {
    if (!user || user.role !== "owner") return;
    const supabase = createClient();

    async function load() {
      const now = new Date();
      const todayStart = new Date(now);
      todayStart.setHours(0, 0, 0, 0);
      const fourteenDaysAgo = new Date(todayStart);
      fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 13);

      const [salesRes, branchesRes, warehousesRes, stockRes, notifRes] = await Promise.all([
        supabase
          .from("sales")
          .select("branch_id, total_amount, created_at")
          .gte("created_at", fourteenDaysAgo.toISOString()),
        supabase.from("branches").select("*").eq("is_active", true).order("name"),
        supabase.from("warehouses").select("*").eq("is_active", true).order("name"),
        supabase.from("stock").select("product_id, batch_id, location_type, location_id, quantity").gt("quantity", 0),
        supabase
          .from("notifications")
          .select("*")
          .neq("status", "read")
          .in("type", ALERT_TYPES as unknown as string[])
          .order("created_at", { ascending: false })
          .limit(20),
      ]);

      const sales = salesRes.data ?? [];
      const branchList = (branchesRes.data as Branch[]) ?? [];
      const warehouseList = (warehousesRes.data as Warehouse[]) ?? [];
      const stock = stockRes.data ?? [];

      setBranches(branchList);
      setWarehouses(warehouseList);
      setAlerts((notifRes.data as AppNotification[]) ?? []);

      // ---- Omzet hari ini / transaksi hari ini (semua toko) ----
      const todaySales = sales.filter((s) => new Date(s.created_at) >= todayStart);
      setOmzetHariIni(todaySales.reduce((sum, s) => sum + Number(s.total_amount), 0));
      setTransaksiHariIni(todaySales.length);

      // ---- Per-toko quick stats (drill-down tabs) ----
      const byBranch: Record<string, { omzet: number; transaksi: number }> = {};
      for (const s of todaySales) {
        const entry = byBranch[s.branch_id] ?? { omzet: 0, transaksi: 0 };
        entry.omzet += Number(s.total_amount);
        entry.transaksi += 1;
        byBranch[s.branch_id] = entry;
      }
      setBranchStats(byBranch);

      // ---- 14-day omzet trend (all branches combined) ----
      const byDay = new Map<string, number>();
      for (let i = 0; i < 14; i++) {
        const d = new Date(fourteenDaysAgo);
        d.setDate(d.getDate() + i);
        byDay.set(d.toISOString().slice(0, 10), 0);
      }
      for (const s of sales) {
        const key = new Date(s.created_at).toISOString().slice(0, 10);
        if (byDay.has(key)) byDay.set(key, (byDay.get(key) ?? 0) + Number(s.total_amount));
      }
      setChartData(
        [...byDay.entries()].map(([date, omzet]) => {
          const d = new Date(date);
          return { date, label: `${d.getDate()}/${d.getMonth() + 1}`, omzet };
        }),
      );

      // ---- Nilai stok = Σ quantity × batches.purchase_price, semua lokasi ----
      const batchIds = [...new Set(stock.map((s) => s.batch_id))];
      const { data: batches } = batchIds.length
        ? await supabase.from("batches").select("id, purchase_price").in("id", batchIds)
        : { data: [] as { id: string; purchase_price: number }[] };
      const priceByBatch = new Map((batches ?? []).map((b) => [b.id, Number(b.purchase_price)]));

      let totalStockValue = 0;
      const byWarehouse: Record<string, { nilaiStok: number; jumlahProduk: number }> = {};
      const productsSeenByWarehouse: Record<string, Set<string>> = {};
      for (const row of stock) {
        const price = priceByBatch.get(row.batch_id) ?? 0;
        const value = Number(row.quantity) * price;
        totalStockValue += value;

        if (row.location_type === "warehouse") {
          const entry = byWarehouse[row.location_id] ?? { nilaiStok: 0, jumlahProduk: 0 };
          entry.nilaiStok += value;
          byWarehouse[row.location_id] = entry;
          const seen = productsSeenByWarehouse[row.location_id] ?? new Set<string>();
          seen.add(row.product_id);
          productsSeenByWarehouse[row.location_id] = seen;
        }
      }
      for (const [wid, seen] of Object.entries(productsSeenByWarehouse)) {
        byWarehouse[wid].jumlahProduk = seen.size;
      }
      setNilaiStok(totalStockValue);
      setWarehouseStats(byWarehouse);

      setLoading(false);
    }

    load();

    // docs/11-ACCEPTANCE-CRITERIA.md "Dashboard Owner": realtime update
    // without a manual refresh when a new transaction/notification lands.
    const channel = supabase
      .channel("owner-dashboard")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "sales" }, () => load())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, () => load())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications" }, () => load())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user]);

  const alertCount = alerts.length;

  const maxOmzet = useMemo(() => Math.max(1, ...chartData.map((d) => d.omzet)), [chartData]);

  return (
    <AppShell title="Dashboard Owner">
      {!userLoading && user && user.role !== "owner" ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlert />
            </EmptyMedia>
            <EmptyTitle>Tidak ada akses</EmptyTitle>
            <EmptyDescription>Halaman ini khusus untuk role Owner.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : loading ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">
                  Omzet Hari Ini (Semua Toko)
                </CardTitle>
                <Wallet className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold">{formatIDR(omzetHariIni)}</p>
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
                <p className="font-mono text-2xl font-semibold">{formatNumber(transaksiHariIni)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">
                  Nilai Stok (Semua Lokasi)
                </CardTitle>
                <WarehouseIcon className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold">{formatIDR(nilaiStok)}</p>
                <p className="text-xs text-muted-foreground">at cost, Σ qty × harga beli</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-normal text-muted-foreground">
                  Alert Aktif
                </CardTitle>
                <AlertTriangle className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold">{formatNumber(alertCount)}</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tren Omzet 14 Hari Terakhir</CardTitle>
            </CardHeader>
            <CardContent>
              <ChartContainer config={chartConfig} className="aspect-auto h-64 w-full">
                <BarChart data={chartData}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={48}
                    domain={[0, maxOmzet]}
                    tickFormatter={(v) => formatNumber(v)}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(value) => formatIDR(Number(value))}
                        labelKey="date"
                      />
                    }
                  />
                  <Bar dataKey="omzet" fill="var(--color-omzet)" radius={0} />
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Alert Aktif</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {alerts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada alert aktif saat ini.</p>
                ) : (
                  alerts.slice(0, 8).map((n) => (
                    <Link key={n.id} href="/notifications">
                      <Alert variant={ALERT_VARIANT[n.type] ?? "default"}>
                        <AlertTriangle />
                        <AlertTitle>{ALERT_LABEL[n.type] ?? n.type}</AlertTitle>
                        <AlertDescription>{n.message}</AlertDescription>
                      </Alert>
                    </Link>
                  ))
                )}
                {alerts.length > 8 && (
                  <Link href="/notifications" className="text-xs text-muted-foreground hover:underline">
                    Lihat semua ({alerts.length})
                  </Link>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Drill-down per Lokasi</CardTitle>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue={branches[0]?.id ?? warehouses[0]?.id ?? "none"}>
                  <TabsList className="flex-wrap">
                    {branches.map((b) => (
                      <TabsTrigger key={b.id} value={b.id}>
                        {b.name}
                      </TabsTrigger>
                    ))}
                    {warehouses.map((w) => (
                      <TabsTrigger key={w.id} value={w.id}>
                        {w.name}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {branches.map((b) => (
                    <TabsContent key={b.id} value={b.id} className="mt-3 space-y-1 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Omzet Hari Ini</span>
                        <span className="font-mono">{formatIDR(branchStats[b.id]?.omzet ?? 0)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Transaksi Hari Ini</span>
                        <span className="font-mono">{formatNumber(branchStats[b.id]?.transaksi ?? 0)}</span>
                      </div>
                    </TabsContent>
                  ))}
                  {warehouses.map((w) => (
                    <TabsContent key={w.id} value={w.id} className="mt-3 space-y-1 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Nilai Stok</span>
                        <span className="font-mono">{formatIDR(warehouseStats[w.id]?.nilaiStok ?? 0)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Jumlah Produk Berbeda</span>
                        <span className="font-mono">{formatNumber(warehouseStats[w.id]?.jumlahProduk ?? 0)}</span>
                      </div>
                    </TabsContent>
                  ))}
                  {branches.length === 0 && warehouses.length === 0 && (
                    <TabsContent value="none" className="mt-3 text-sm text-muted-foreground">
                      Belum ada toko/gudang.
                    </TabsContent>
                  )}
                </Tabs>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </AppShell>
  );
}
