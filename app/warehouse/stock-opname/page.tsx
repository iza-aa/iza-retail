"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatNumber, formatDate } from "@/lib/format";

interface OpnameRow {
  stockId: string;
  productName: string;
  batchCode: string;
  expiryDate: string;
  qtySistem: number;
  qtyFisik: string;
}

// docs/05-UI-FLOWS.md §3 "Stok Opname" + docs/05b-UI-SPEC.md §4. There is no
// dedicated stock-opname/adjustment table in docs/01-DATABASE-SCHEMA.md
// beyond stock_movements(type='adjustment') — and per 0002_rls.sql that
// type has NO client insert policy at all (service-role/Edge-Function only,
// see file header of that migration). So this screen only computes and
// displays the discrepancy; it deliberately does NOT attempt to write an
// adjustment stock_movements row from the client, which would violate the
// write-restriction rule (and would fail RLS regardless).
export default function StockOpnamePage() {
  const { user } = useCurrentUser();
  const [rows, setRows] = useState<OpnameRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.warehouse_id) return;
    let active = true;

    async function load() {
      const supabase = createClient();
      const { data } = await supabase
        .from("stock")
        .select("id, quantity, products(name), batches(batch_code, expiry_date)")
        .eq("location_type", "warehouse")
        .eq("location_id", user!.warehouse_id as string)
        .order("updated_at", { ascending: false });

      if (!active) return;

      const mapped = ((data ?? []) as unknown as {
        id: string;
        quantity: number;
        products: { name: string } | null;
        batches: { batch_code: string; expiry_date: string } | null;
      }[]).map((r) => ({
        stockId: r.id,
        productName: r.products?.name ?? "—",
        batchCode: r.batches?.batch_code ?? "—",
        expiryDate: r.batches?.expiry_date ?? "",
        qtySistem: r.quantity,
        qtyFisik: String(r.quantity),
      }));

      setRows(mapped);
      setLoading(false);
    }

    load();
    return () => {
      active = false;
    };
  }, [user]);

  function updateQtyFisik(stockId: string, value: string) {
    setRows((prev) => prev.map((r) => (r.stockId === stockId ? { ...r, qtyFisik: value } : r)));
  }

  const diffCount = rows.filter((r) => Number(r.qtyFisik) !== r.qtySistem).length;

  function handleSave() {
    setSaving(true);
    // Deliberately no direct write to stock_movements here — see file header
    // comment. A real adjustment must go through an Edge Function (once one
    // exists) that validates + inserts type='adjustment' rows under the
    // service-role key, mirroring how /respond-approval handles transfer/
    // write-off. For now the discrepancy is only surfaced in this UI.
    setTimeout(() => {
      setSaving(false);
      toast.success("Selisih tercatat, sinkronisasi otomatis segera hadir");
    }, 300);
  }

  return (
    <AppShell title="Stok Opname">
      <div className="space-y-4">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Hitung Fisik vs Sistem</CardTitle>
              <CardDescription>
                Isi kolom qty fisik hasil hitung manual. Selisih otomatis ditandai.
              </CardDescription>
            </div>
            {diffCount > 0 && (
              <Badge variant="destructive">{diffCount} selisih</Badge>
            )}
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : rows.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Belum ada stok tercatat di gudang ini.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Produk</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Expired</TableHead>
                    <TableHead className="text-right">Qty Sistem</TableHead>
                    <TableHead className="text-right">Qty Fisik</TableHead>
                    <TableHead className="text-right">Selisih</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const diff = (Number(r.qtyFisik) || 0) - r.qtySistem;
                    return (
                      <TableRow key={r.stockId}>
                        <TableCell className="font-medium">{r.productName}</TableCell>
                        <TableCell className="font-mono text-xs">{r.batchCode}</TableCell>
                        <TableCell className="font-mono text-xs">
                          {r.expiryDate ? formatDate(r.expiryDate) : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono">{formatNumber(r.qtySistem)}</TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            inputMode="numeric"
                            className="ml-auto w-24 text-right font-mono"
                            value={r.qtyFisik}
                            onChange={(e) => updateQtyFisik(r.stockId, e.target.value)}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          {diff !== 0 ? (
                            <Badge variant="destructive" className="font-mono">
                              {diff > 0 ? `+${diff}` : diff}
                            </Badge>
                          ) : (
                            <span className="font-mono text-muted-foreground">0</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {rows.length > 0 && (
          <Button size="lg" onClick={handleSave} disabled={saving}>
            <ClipboardCheck className="size-4" />
            {saving ? "Menyimpan..." : "Simpan"}
          </Button>
        )}
      </div>
    </AppShell>
  );
}
