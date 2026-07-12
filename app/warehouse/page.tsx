"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PackagePlus, Boxes, Wallet, AlertTriangle, CheckSquare, Clock } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatNumber, formatDateTime, daysUntil } from "@/lib/format";

interface RecentMovement {
  id: string;
  type: string;
  quantity: number;
  created_at: string;
  product_name: string;
}

// docs/05-UI-FLOWS.md §4 + docs/05b-UI-SPEC.md §5 — warehouse-scoped KPI
// dashboard. Grid of Card KPIs, font-mono numbers, plus the pending-approval
// count for kepala_gudang and a short recent stock_movements feed.
export default function WarehouseDashboardPage() {
  const { user } = useCurrentUser();
  const [loading, setLoading] = useState(true);
  const [totalQty, setTotalQty] = useState(0);
  const [distinctProducts, setDistinctProducts] = useState(0);
  const [totalValue, setTotalValue] = useState(0);
  const [expiringSoon, setExpiringSoon] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [recent, setRecent] = useState<RecentMovement[]>([]);

  useEffect(() => {
    if (!user?.warehouse_id) return;
    let active = true;

    async function load() {
      const supabase = createClient();
      const wh = user!.warehouse_id as string;

      const [{ data: stockRows }, { data: movementRows }] = await Promise.all([
        supabase
          .from("stock")
          .select("quantity, product_id, batches(expiry_date, purchase_price)")
          .eq("location_type", "warehouse")
          .eq("location_id", wh)
          .gt("quantity", 0),
        supabase
          .from("stock_movements")
          .select("id, type, quantity, created_at, products(name)")
          .or(
            `and(from_location_type.eq.warehouse,from_location_id.eq.${wh}),and(to_location_type.eq.warehouse,to_location_id.eq.${wh})`,
          )
          .order("created_at", { ascending: false })
          .limit(8),
      ]);

      if (!active) return;

      const rows = (stockRows ?? []) as unknown as {
        quantity: number;
        product_id: string;
        batches: { expiry_date: string; purchase_price: number } | null;
      }[];

      setTotalQty(rows.reduce((sum, r) => sum + r.quantity, 0));
      setDistinctProducts(new Set(rows.map((r) => r.product_id)).size);
      setTotalValue(rows.reduce((sum, r) => sum + r.quantity * (r.batches?.purchase_price ?? 0), 0));
      setExpiringSoon(
        rows.filter((r) => r.batches && daysUntil(r.batches.expiry_date) <= 14).length,
      );

      const movements = (movementRows ?? []) as unknown as {
        id: string;
        type: string;
        quantity: number;
        created_at: string;
        products: { name: string } | null;
      }[];
      setRecent(
        movements.map((m) => ({
          id: m.id,
          type: m.type,
          quantity: m.quantity,
          created_at: m.created_at,
          product_name: m.products?.name ?? "—",
        })),
      );

      if (user!.role === "kepala_gudang") {
        const [{ count: transferCount }, { count: writeOffCount }] = await Promise.all([
          supabase
            .from("transfers")
            .select("id", { count: "exact", head: true })
            .eq("from_location_type", "warehouse")
            .eq("from_location_id", wh)
            .eq("status", "pending_approval"),
          supabase
            .from("write_offs")
            .select("id", { count: "exact", head: true })
            .eq("location_type", "warehouse")
            .eq("location_id", wh)
            .eq("status", "pending_approval"),
        ]);
        if (active) setPendingApprovals((transferCount ?? 0) + (writeOffCount ?? 0));
      }

      if (active) setLoading(false);
    }

    load();
    return () => {
      active = false;
    };
  }, [user]);

  const movementLabel: Record<string, string> = {
    receipt: "Penerimaan",
    transfer: "Transfer",
    sale: "Penjualan",
    write_off: "Write-off",
    adjustment: "Penyesuaian",
  };

  return (
    <AppShell title="Dashboard Gudang">
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-0">
              <CardTitle className="text-sm text-muted-foreground">Total Stok (pack)</CardTitle>
              <Boxes className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-24" />
              ) : (
                <p className="font-mono text-2xl font-semibold">{formatNumber(totalQty)}</p>
              )}
              <p className="text-xs text-muted-foreground">{formatNumber(distinctProducts)} produk berbeda</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-0">
              <CardTitle className="text-sm text-muted-foreground">Nilai Stok</CardTitle>
              <Wallet className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-32" />
              ) : (
                <p className="font-mono text-2xl font-semibold">{formatIDR(totalValue)}</p>
              )}
              <p className="text-xs text-muted-foreground">at cost, harga beli</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-0">
              <CardTitle className="text-sm text-muted-foreground">Mendekati Expired</CardTitle>
              <AlertTriangle className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-12" />
              ) : (
                <p className="font-mono text-2xl font-semibold">{formatNumber(expiringSoon)}</p>
              )}
              <p className="text-xs text-muted-foreground">batch, ≤ H-14</p>
            </CardContent>
          </Card>

          {user?.role === "kepala_gudang" ? (
            <Link href="/warehouse/approvals">
              <Card className="h-full transition-colors hover:bg-accent/50">
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-0">
                  <CardTitle className="text-sm text-muted-foreground">Approval Pending</CardTitle>
                  <CheckSquare className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  {loading ? (
                    <Skeleton className="h-8 w-12" />
                  ) : (
                    <p className="font-mono text-2xl font-semibold">{formatNumber(pendingApprovals)}</p>
                  )}
                  <p className="text-xs text-muted-foreground">transfer + write-off</p>
                </CardContent>
              </Card>
            </Link>
          ) : (
            <Link href="/warehouse/receipt">
              <Card className="h-full transition-colors hover:bg-accent/50">
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-0">
                  <CardTitle className="text-sm text-muted-foreground">Terima Barang</CardTitle>
                  <PackagePlus className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <p className="text-sm">Mulai goods receipt baru →</p>
                </CardContent>
              </Card>
            </Link>
          )}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pergerakan Stok Terbaru</CardTitle>
            <CardDescription>8 transaksi terakhir yang melibatkan gudang ini.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </>
            ) : recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pergerakan stok.</p>
            ) : (
              recent.map((m) => (
                <div key={m.id} className="flex items-center justify-between border-b py-2 last:border-0">
                  <div className="flex items-center gap-3">
                    <Badge variant="outline">{movementLabel[m.type] ?? m.type}</Badge>
                    <span className="text-sm">{m.product_name}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono text-sm">{formatNumber(m.quantity)}</span>
                    <span className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
                      <Clock className="size-3" />
                      {formatDateTime(m.created_at)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
