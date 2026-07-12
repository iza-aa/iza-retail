"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ScanLine, Trash2 } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { QrScannerDialog } from "@/components/shared/qr-scanner-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatDate, formatNumber } from "@/lib/format";
import type { Product, WriteOffReason } from "@/lib/types";

interface ProductOption {
  label: string;
  value: string;
}

interface BatchOption {
  label: string;
  value: string;
  quantityAvailable: number;
}

const REASON_LABEL: Record<WriteOffReason, string> = {
  expired: "Kadaluarsa",
  damaged: "Rusak",
  other: "Lain-lain",
};

export default function PosWriteOffPage() {
  const { user } = useCurrentUser();

  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [productId, setProductId] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [batchOptions, setBatchOptions] = useState<BatchOption[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [batchId, setBatchId] = useState<string | null>(null);

  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<WriteOffReason | "">("");
  const [submitting, setSubmitting] = useState(false);

  // Product master list — wrapped so a failed/offline fetch never blank-screens the form.
  useEffect(() => {
    let active = true;
    async function load() {
      const supabase = createClient();
      try {
        const { data, error } = await supabase.from("products").select("*").eq("is_active", true).order("name");
        if (error) throw error;
        if (active) setProducts((data as Product[]) ?? []);
      } catch {
        if (active) toast.error("Gagal memuat daftar produk");
      } finally {
        if (active) setLoadingProducts(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const productOptions = useMemo<ProductOption[]>(
    () => products.map((p) => ({ label: `${p.name} (${p.sku})`, value: p.id })),
    [products],
  );

  const selectedProduct = useMemo(() => products.find((p) => p.id === productId) ?? null, [products, productId]);

  // Write-offs require a batch_id (schema: write_offs.batch_id is NOT NULL), and a cashier
  // reporting a walk-in write-off usually doesn't know which batch a product came from —
  // so we look up the branch's available batches for the chosen product (stock joined with
  // batches) and let them pick from that, per docs/02-BUSINESS-RULES.md §1 & §5.
  const loadBatches = useCallback(
    async (pid: string) => {
      if (!user?.branch_id) return;
      setLoadingBatches(true);
      setBatchId(null);
      setBatchOptions([]);
      const supabase = createClient();
      try {
        const { data, error } = await supabase
          .from("stock")
          .select("batch_id, quantity, batches(batch_code, expiry_date)")
          .eq("product_id", pid)
          .eq("location_type", "branch")
          .eq("location_id", user.branch_id)
          .gt("quantity", 0);
        if (error) throw error;
        const rows =
          (data as unknown as {
            batch_id: string;
            quantity: number;
            batches: { batch_code: string; expiry_date: string } | null;
          }[]) ?? [];
        const options: BatchOption[] = rows.map((row) => ({
          label: `${row.batches?.batch_code ?? row.batch_id.slice(0, 8)} · exp ${
            row.batches?.expiry_date ? formatDate(row.batches.expiry_date) : "-"
          } · stok ${formatNumber(row.quantity)}`,
          value: row.batch_id,
          quantityAvailable: row.quantity,
        }));
        setBatchOptions(options);
        if (options.length === 0) {
          toast.error("Tidak ada stok batch untuk produk ini di cabang Anda");
        }
      } catch {
        toast.error("Gagal memuat batch produk");
      } finally {
        setLoadingBatches(false);
      }
    },
    [user],
  );

  useEffect(() => {
    if (productId) void loadBatches(productId);
  }, [productId, loadBatches]);

  const handleScan = useCallback(async (rawValue: string) => {
    const supabase = createClient();
    try {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("barcode_manufacturer", rawValue.trim())
        .eq("is_active", true)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        toast.error("Produk tidak ditemukan");
        return;
      }
      const product = data as Product;
      setProducts((prev) => (prev.some((p) => p.id === product.id) ? prev : [...prev, product]));
      setProductId(product.id);
    } catch {
      toast.error("Produk tidak ditemukan");
    }
  }, []);

  const selectedBatch = batchOptions.find((b) => b.value === batchId) ?? null;
  const quantityNum = Number(quantity) || 0;
  const canSubmit =
    !!user &&
    !!productId &&
    !!batchId &&
    !!reason &&
    quantityNum > 0 &&
    (!selectedBatch || quantityNum <= selectedBatch.quantityAvailable) &&
    !submitting;

  const resetForm = useCallback(() => {
    setProductId(null);
    setBatchId(null);
    setBatchOptions([]);
    setQuantity("");
    setReason("");
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!user || !productId || !batchId || !reason || quantityNum <= 0) return;
      setSubmitting(true);
      const supabase = createClient();
      try {
        // write_offs is client-writable (unlike stock_movements/stock/journal_entries, see
        // docs/09-POWERSYNC-CONFIG.md §3) — it only ever enters the pending_approval queue,
        // the approver's decision is what actually moves stock server-side.
        // estimated_loss_value is computed by a DB trigger from batches.purchase_price
        // (docs/02-BUSINESS-RULES.md §2) — never set it from the client.
        const { error } = await supabase.from("write_offs").insert({
          id: crypto.randomUUID(),
          product_id: productId,
          batch_id: batchId,
          location_type: "branch",
          location_id: user.branch_id,
          quantity: quantityNum,
          reason,
          reported_by: user.id,
          status: "pending_approval",
        });
        if (error) throw error;
        toast.success("Laporan write-off terkirim untuk approval Kepala Cabang");
        resetForm();
      } catch {
        toast.error("Gagal mengirim laporan write-off", { description: "Coba lagi." });
      } finally {
        setSubmitting(false);
      }
    },
    [user, productId, batchId, reason, quantityNum, resetForm],
  );

  return (
    <AppShell title="Lapor Write-off">
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle>Lapor Barang Rusak / Kadaluarsa</CardTitle>
          <CardDescription>
            Untuk barang yang ditemukan rusak/kadaluarsa di toko. Laporan masuk ke antrean approval Kepala
            Cabang, sama seperti write-off dari gudang.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Produk</Label>
              <div className="flex gap-2">
                {loadingProducts ? (
                  <Skeleton className="h-11 flex-1" />
                ) : (
                  <Combobox items={productOptions} value={productId} onValueChange={(v) => setProductId(v)}>
                    <ComboboxInput placeholder="Cari nama atau SKU produk..." className="h-11 w-full flex-1" />
                    <ComboboxContent>
                      <ComboboxEmpty>Produk tidak ditemukan</ComboboxEmpty>
                      <ComboboxList>
                        {(item: ProductOption) => (
                          <ComboboxItem key={item.value} value={item.value}>
                            {item.label}
                          </ComboboxItem>
                        )}
                      </ComboboxList>
                    </ComboboxContent>
                  </Combobox>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="icon-lg"
                  className="size-11 shrink-0"
                  onClick={() => setScannerOpen(true)}
                  aria-label="Scan barcode produk"
                >
                  <ScanLine className="size-5" />
                </Button>
              </div>
              {selectedProduct && (
                <p className="text-xs text-muted-foreground">
                  Kategori {selectedProduct.category} · {selectedProduct.unit}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Batch</Label>
              {loadingBatches ? (
                <Skeleton className="h-11 w-full" />
              ) : (
                <Combobox
                  items={batchOptions}
                  value={batchId}
                  onValueChange={(v) => setBatchId(v)}
                  disabled={!productId || batchOptions.length === 0}
                >
                  <ComboboxInput
                    placeholder={productId ? "Pilih batch..." : "Pilih produk terlebih dahulu"}
                    className="h-11 w-full"
                    disabled={!productId || batchOptions.length === 0}
                  />
                  <ComboboxContent>
                    <ComboboxEmpty>Tidak ada batch tersedia</ComboboxEmpty>
                    <ComboboxList>
                      {(item: BatchOption) => (
                        <ComboboxItem key={item.value} value={item.value}>
                          {item.label}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wo-quantity">Jumlah</Label>
              <Input
                id="wo-quantity"
                type="number"
                inputMode="numeric"
                min={1}
                max={selectedBatch?.quantityAvailable}
                className="h-11 font-mono"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
              />
              {selectedBatch && (
                <p className="text-xs text-muted-foreground">
                  Stok tersedia di batch ini:{" "}
                  <span className="font-mono">{formatNumber(selectedBatch.quantityAvailable)}</span>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Alasan</Label>
              <Select value={reason || undefined} onValueChange={(v) => setReason(v as WriteOffReason)}>
                <SelectTrigger className="h-11 w-full">
                  <SelectValue placeholder="Pilih alasan" />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(REASON_LABEL) as WriteOffReason[]).map((r) => (
                    <SelectItem key={r} value={r}>
                      {REASON_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button type="submit" className="h-12 w-full text-base" disabled={!canSubmit}>
              <Trash2 className="size-4" />
              {submitting ? "Mengirim..." : "Kirim Laporan"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <QrScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan Barcode Produk"
        description="Arahkan kamera ke barcode kemasan produk yang akan dilaporkan."
        onScan={handleScan}
      />
    </AppShell>
  );
}
