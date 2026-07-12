"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldAlert, Send } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatNumber, formatDateTime } from "@/lib/format";
import type { Product, Warehouse, Transfer } from "@/lib/types";

interface ProductOption {
  value: string;
  label: string;
}

const STATUS_VARIANT: Record<string, "default" | "outline" | "destructive" | "secondary"> = {
  pending_approval: "outline",
  approved: "default",
  rejected: "destructive",
  completed: "secondary",
};

const STATUS_LABEL: Record<string, string> = {
  pending_approval: "Menunggu",
  approved: "Disetujui",
  rejected: "Ditolak",
  completed: "Selesai",
};

// docs/05-UI-FLOWS.md §4 "Request restock" — Kepala Cabang requests stock
// from a warehouse. Modeled as a `transfers` row with to_location = this
// branch, from_location = the chosen warehouse (docs/01-DATABASE-SCHEMA.md),
// approved by that warehouse's Kepala Gudang, not by this page.
export default function BranchRestockPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [history, setHistory] = useState<Transfer[]>([]);
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const [warehouseNames, setWarehouseNames] = useState<Record<string, string>>({});
  const [loadingHistory, setLoadingHistory] = useState(true);

  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null);
  const [qty, setQty] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function loadMaster() {
    const supabase = createClient();
    const [productsRes, warehousesRes] = await Promise.all([
      supabase.from("products").select("*").eq("is_active", true).order("name"),
      supabase.from("warehouses").select("*").eq("is_active", true).order("name"),
    ]);
    setProducts((productsRes.data as Product[]) ?? []);
    setWarehouses((warehousesRes.data as Warehouse[]) ?? []);
    setWarehouseNames(
      Object.fromEntries(((warehousesRes.data as Warehouse[]) ?? []).map((w) => [w.id, w.name])),
    );
  }

  async function loadHistory() {
    if (!user?.branch_id) return;
    setLoadingHistory(true);
    const supabase = createClient();
    const { data } = await supabase
      .from("transfers")
      .select("*")
      .eq("to_location_type", "branch")
      .eq("to_location_id", user.branch_id)
      .order("created_at", { ascending: false })
      .limit(20);

    const list = (data as Transfer[]) ?? [];
    setHistory(list);

    const productIds = [...new Set(list.map((t) => t.product_id))];
    if (productIds.length) {
      const { data: prods } = await supabase.from("products").select("id, name").in("id", productIds);
      setProductNames((prev) => ({
        ...prev,
        ...Object.fromEntries((prods ?? []).map((p: { id: string; name: string }) => [p.id, p.name])),
      }));
    }
    setLoadingHistory(false);
  }

  useEffect(() => {
    loadMaster();
  }, []);

  useEffect(() => {
    loadHistory();
  }, [user]);

  const productOptions: ProductOption[] = products.map((p) => ({
    value: p.id,
    label: `${p.name} (${p.sku})`,
  }));

  async function handleSubmit() {
    if (!user?.branch_id) return;
    if (!selectedProduct) {
      toast.error("Pilih produk terlebih dahulu");
      return;
    }
    const qtyNum = Number(qty);
    if (!Number.isInteger(qtyNum) || qtyNum <= 0) {
      toast.error("Qty harus bilangan bulat lebih dari 0");
      return;
    }
    if (!warehouseId) {
      toast.error("Pilih gudang tujuan permintaan");
      return;
    }

    setSubmitting(true);
    const supabase = createClient();

    // submit-transfer already exists server-side (supabase/functions/submit-
    // transfer) — it inserts the `transfers` row AND triggers the approval
    // notification to the source warehouse's Kepala Gudang in one call, so
    // we invoke it instead of inserting `transfers` directly from the client.
    const { error } = await supabase.functions.invoke("submit-transfer", {
      body: {
        product_id: selectedProduct.value,
        from_location_type: "warehouse",
        from_location_id: warehouseId,
        to_location_type: "branch",
        to_location_id: user.branch_id,
        requested_qty: qtyNum,
        requested_by: user.id,
        notes: notes.trim() || null,
      },
    });

    setSubmitting(false);

    if (error) {
      toast.error("Gagal mengirim permintaan restock", {
        description: error.message ?? "Edge Function 'submit-transfer' belum bisa dihubungi.",
      });
      return;
    }

    toast.success("Permintaan restock diajukan");
    setSelectedProduct(null);
    setQty("");
    setWarehouseId("");
    setNotes("");
    loadHistory();
  }

  return (
    <AppShell title="Request Restock">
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
      ) : (
        <div className="max-w-2xl space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Minta Restock dari Gudang</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Produk</Label>
                <Combobox
                  items={productOptions}
                  value={selectedProduct}
                  onValueChange={(v) => setSelectedProduct(v as ProductOption | null)}
                >
                  <ComboboxInput placeholder="Cari produk..." className="w-full" />
                  <ComboboxContent>
                    <ComboboxEmpty>Produk tidak ditemukan</ComboboxEmpty>
                    <ComboboxList>
                      {(item: ProductOption) => (
                        <ComboboxItem key={item.value} value={item}>
                          {item.label}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              </div>
              <div className="space-y-1.5">
                <Label>Qty Dibutuhkan</Label>
                <Input
                  type="number"
                  className="font-mono"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Gudang Tujuan Permintaan</Label>
                <Select value={warehouseId} onValueChange={(val) => setWarehouseId(val || "")}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Pilih gudang" />
                  </SelectTrigger>
                  <SelectContent>
                    {warehouses.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Catatan (opsional)</Label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
              </div>
              <Button onClick={handleSubmit} disabled={submitting}>
                <Send className="size-4" />
                Kirim Permintaan
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Riwayat Permintaan</CardTitle>
            </CardHeader>
            <CardContent>
              {loadingHistory ? (
                <Skeleton className="h-32 w-full" />
              ) : history.length === 0 ? (
                <p className="text-sm text-muted-foreground">Belum ada permintaan restock.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Produk</TableHead>
                      <TableHead>Dari Gudang</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Tanggal</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell className="font-medium">
                          {productNames[t.product_id] ?? "—"}
                        </TableCell>
                        <TableCell>{warehouseNames[t.from_location_id] ?? "—"}</TableCell>
                        <TableCell className="text-right font-mono">
                          {formatNumber(t.requested_qty)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={STATUS_VARIANT[t.status] ?? "outline"}>
                            {STATUS_LABEL[t.status] ?? t.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDateTime(t.created_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
