"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ClipboardList } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatDateTime } from "@/lib/format";
import type { PaymentMethod, Sale, SaleItem } from "@/lib/types";

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Tunai",
  edc: "EDC",
  qris: "QRIS",
};

interface SaleItemDetail extends SaleItem {
  productName: string;
}

export default function PosHistoryPage() {
  const { user } = useCurrentUser();
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [items, setItems] = useState<SaleItemDetail[] | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);

  // Today's sales for this cashier's own branch. Wrapped so a failed/offline
  // fetch never blank-screens the page — it just shows the empty state.
  useEffect(() => {
    if (!user?.branch_id) return;
    let active = true;

    async function load() {
      const supabase = createClient();
      try {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const { data, error } = await supabase
          .from("sales")
          .select("*")
          .eq("branch_id", user!.branch_id as string)
          .gte("created_at", startOfDay.toISOString())
          .order("created_at", { ascending: false });
        if (error) throw error;
        if (active) setSales((data as Sale[]) ?? []);
      } catch {
        if (active) toast.error("Gagal memuat riwayat transaksi");
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [user]);

  const openDetail = useCallback(async (sale: Sale) => {
    setSelectedSale(sale);
    setItems(null);
    setLoadingItems(true);
    const supabase = createClient();
    try {
      const { data, error } = await supabase
        .from("sale_items")
        .select("*, products(name)")
        .eq("sale_id", sale.id);
      if (error) throw error;
      const rows = (data as unknown as (SaleItem & { products: { name: string } | null })[]) ?? [];
      setItems(
        rows.map((row) => ({
          ...row,
          productName: row.products?.name ?? "Produk tidak diketahui",
        })),
      );
    } catch {
      toast.error("Gagal memuat detail transaksi");
      setItems([]);
    } finally {
      setLoadingItems(false);
    }
  }, []);

  return (
    <AppShell title="Riwayat Hari Ini">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Riwayat transaksi hari ini di cabang Anda, termasuk yang belum sinkron ke server.
        </p>

        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : sales.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ClipboardList />
              </EmptyMedia>
              <EmptyTitle>Belum ada transaksi</EmptyTitle>
              <EmptyDescription>Transaksi hari ini akan muncul di sini.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ScrollArea className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Waktu</TableHead>
                  <TableHead>Metode Bayar</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status Sync</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sales.map((sale) => (
                  <TableRow key={sale.id} className="cursor-pointer" onClick={() => openDetail(sale)}>
                    <TableCell>{formatDateTime(sale.created_at)}</TableCell>
                    <TableCell>{PAYMENT_LABEL[sale.payment_method]}</TableCell>
                    <TableCell className="text-right font-mono">{formatIDR(sale.total_amount)}</TableCell>
                    <TableCell>
                      {sale.synced_at ? (
                        <Badge variant="secondary">Tersinkron</Badge>
                      ) : (
                        <Badge variant="outline">Belum sync</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        )}
      </div>

      <Dialog open={!!selectedSale} onOpenChange={(open) => !open && setSelectedSale(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Detail Transaksi</DialogTitle>
            <DialogDescription>
              {selectedSale
                ? `${formatDateTime(selectedSale.created_at)} · ${PAYMENT_LABEL[selectedSale.payment_method]}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {loadingItems ? (
            <div className="space-y-2">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-2/3" />
            </div>
          ) : (
            <div className="space-y-2">
              {items?.map((item) => (
                <div key={item.id} className="flex justify-between text-sm">
                  <span>
                    {item.productName} <span className="text-muted-foreground">x{item.quantity}</span>
                  </span>
                  <span className="font-mono">{formatIDR(item.subtotal)}</span>
                </div>
              ))}
              {selectedSale && (
                <div className="flex justify-between border-t pt-2 text-sm font-medium">
                  <span>Total</span>
                  <span className="font-mono">{formatIDR(selectedSale.total_amount)}</span>
                </div>
              )}
              {selectedSale && !selectedSale.synced_at && (
                <p className="pt-1 text-xs text-muted-foreground">
                  Transaksi ini tersimpan lokal dan belum tersinkron ke server.
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
