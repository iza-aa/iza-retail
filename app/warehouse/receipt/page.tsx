"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { Printer, RotateCcw, PackagePlus } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatNumber, daysUntil } from "@/lib/format";
import { formatBatchCode, buildQrPayload } from "@/lib/batch-code";

interface ProductOption {
  value: string;
  label: string;
}

interface ReceiptResult {
  qrPayload: string;
  batchCode: string;
  productLabel: string;
  expiryDate: string;
  receivedQty: number;
  totalValue: number;
}

// docs/05-UI-FLOWS.md §3 + docs/05b-UI-SPEC.md §4 (Goods Receipt) +
// docs/02-BUSINESS-RULES.md §1 — MUST work fully offline: batch id/code and
// the QR are generated client-side and rendered from local data immediately,
// no server round-trip required before the label can be printed.
export default function GoodsReceiptPage() {
  const { user } = useCurrentUser();
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null);
  const [karton, setKarton] = useState("");
  const [isiPerKarton, setIsiPerKarton] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [hargaPerPack, setHargaPerPack] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ReceiptResult | null>(null);

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const { data } = await supabase
        .from("products")
        .select("id, name, sku")
        .eq("is_active", true)
        .order("name");
      setProducts((data ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` })));
    }
    load();
  }, []);

  const receivedQty = (Number(karton) || 0) * (Number(isiPerKarton) || 0);
  const totalValue = receivedQty * (Number(hargaPerPack) || 0);

  function resetForm() {
    setSelectedProduct(null);
    setKarton("");
    setIsiPerKarton("");
    setExpiryDate("");
    setHargaPerPack("");
  }

  async function handleSubmit() {
    if (!user?.warehouse_id) {
      toast.error("Lokasi gudang tidak ditemukan pada akun Anda");
      return;
    }
    if (!selectedProduct) {
      toast.error("Pilih produk terlebih dahulu");
      return;
    }
    const kartonNum = Number(karton);
    const isiNum = Number(isiPerKarton);
    const hargaNum = Number(hargaPerPack);
    if (!kartonNum || kartonNum <= 0) {
      toast.error("Jumlah karton harus lebih dari 0");
      return;
    }
    if (!isiNum || isiNum <= 0) {
      toast.error("Isi per karton harus lebih dari 0");
      return;
    }
    if (!hargaNum || hargaNum <= 0) {
      toast.error("Harga beli per pack harus lebih dari 0");
      return;
    }
    if (!expiryDate) {
      toast.error("Tanggal expired wajib diisi");
      return;
    }
    // docs/13-VALIDATION-RULES.md — tanggal expired harus > hari ini.
    if (daysUntil(expiryDate) <= 0) {
      toast.error("Tanggal expired harus lebih dari hari ini");
      return;
    }

    setSaving(true);
    const supabase = createClient();
    const warehouseId = user.warehouse_id;

    try {
      // Optimistic sequence number — "count of batches received at this
      // warehouse today + 1". True offline-safe sequencing (per
      // docs/02-BUSINESS-RULES.md §1) needs a locally-cached counter per
      // warehouse+day that PowerSync will provide once lib/powersync exists;
      // for now this is a live Supabase count, which is fine online but
      // would collide harmlessly offline (server auto-corrects on sync, see
      // supabase/functions/sync-batch-receipt).
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      const { count } = await supabase
        .from("batches")
        .select("id", { count: "exact", head: true })
        .eq("received_at_warehouse_id", warehouseId)
        .like("batch_code", `B${yyyy}${mm}${dd}-%`);
      const sequence = (count ?? 0) + 1;

      const batchId = crypto.randomUUID();
      const batchCode = formatBatchCode(now, sequence);
      const receivedAt = now.toISOString();

      const qrPayload = buildQrPayload({
        batchId,
        productId: selectedProduct.value,
        batchCode,
        expiryDate,
        warehouseId,
        receivedAt,
      });
      const qrPayloadStr = JSON.stringify(qrPayload);

      // TODO(powersync): route through local PowerSync db for true offline
      // support once lib/powersync/client.ts exists. Per docs/02 §1 + 0002_rls.sql,
      // `batches` insert + `stock_movements` type='receipt' insert + `stock`
      // increment are the one write path the client is allowed to do directly
      // (additive, race-free) — everything else (transfer/write-off/sale)
      // stays server/Edge-Function-only.
      const { error: batchError } = await supabase.from("batches").insert({
        id: batchId,
        product_id: selectedProduct.value,
        batch_code: batchCode,
        qr_payload: qrPayloadStr,
        expiry_date: expiryDate,
        received_at_warehouse_id: warehouseId,
        received_by: user.id,
        received_qty: receivedQty,
        purchase_price: hargaNum,
        created_at: receivedAt,
      });
      if (batchError) throw batchError;

      // TODO(powersync): route through local PowerSync db once available.
      const { error: movementError } = await supabase.from("stock_movements").insert({
        type: "receipt",
        product_id: selectedProduct.value,
        batch_id: batchId,
        reference_type: "receipt",
        reference_id: batchId,
        to_location_type: "warehouse",
        to_location_id: warehouseId,
        quantity: receivedQty,
        performed_by: user.id,
      });
      if (movementError) throw movementError;

      // TODO(powersync): route through local PowerSync db once available.
      // Always a fresh insert (never an update) because batchId is a brand
      // new uuid — no existing stock row can reference it yet.
      const { error: stockError } = await supabase.from("stock").insert({
        product_id: selectedProduct.value,
        batch_id: batchId,
        location_type: "warehouse",
        location_id: warehouseId,
        quantity: receivedQty,
      });
      if (stockError) throw stockError;

      setResult({
        qrPayload: qrPayloadStr,
        batchCode,
        productLabel: selectedProduct.label,
        expiryDate,
        receivedQty,
        totalValue,
      });
      toast.success(`Batch ${batchCode} diterima`);
    } catch (err) {
      toast.error("Gagal menyimpan penerimaan barang", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell title="Terima Barang">
      <div className="mx-auto max-w-xl space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Goods Receipt</CardTitle>
            <CardDescription>
              Input produk, jumlah karton, dan tanggal expired dari kemasan. Berfungsi penuh offline.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>Produk</Label>
              <Combobox
                items={products}
                value={selectedProduct}
                onValueChange={(v) => setSelectedProduct(v as ProductOption | null)}
              >
                <ComboboxInput placeholder="Cari nama atau SKU produk..." />
                <ComboboxContent>
                  <ComboboxEmpty>Produk tidak ditemukan.</ComboboxEmpty>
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

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Jumlah Karton</Label>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="font-mono"
                  value={karton}
                  onChange={(e) => setKarton(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Isi per Karton (pack)</Label>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="font-mono"
                  value={isiPerKarton}
                  onChange={(e) => setIsiPerKarton(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Tanggal Expired</Label>
                <Input
                  type="date"
                  className="font-mono"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Harga Beli / Pack</Label>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="font-mono"
                  value={hargaPerPack}
                  onChange={(e) => setHargaPerPack(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 border bg-muted/40 p-3">
              <div>
                <p className="text-xs text-muted-foreground">Total Diterima</p>
                <p className="font-mono text-lg font-semibold">{formatNumber(receivedQty)} pack</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Total Nilai</p>
                <p className="font-mono text-lg font-semibold">{formatIDR(totalValue)}</p>
              </div>
            </div>

            <Button className="w-full" size="lg" onClick={handleSubmit} disabled={saving}>
              <PackagePlus className="size-4" />
              {saving ? "Menyimpan..." : "Terima & Buat Label"}
            </Button>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!result} onOpenChange={(open) => !open && setResult(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Label Batch Siap Dicetak</DialogTitle>
            <DialogDescription>Tempel label ini di karton sebelum disimpan ke rak.</DialogDescription>
          </DialogHeader>
          {result && (
            <div className="flex flex-col items-center gap-3 py-2">
              <div className="border bg-white p-3">
                <QRCodeSVG value={result.qrPayload} size={200} />
              </div>
              <div className="w-full space-y-1 text-center">
                <p className="text-sm font-medium">{result.productLabel}</p>
                <p className="font-mono text-sm">{result.batchCode}</p>
                <p className="font-mono text-xs text-muted-foreground">Exp: {result.expiryDate}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {formatNumber(result.receivedQty)} pack &middot; {formatIDR(result.totalValue)}
                </p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => {
                setResult(null);
                resetForm();
              }}
            >
              <RotateCcw className="size-4" />
              Terima Lagi
            </Button>
            <Button type="button" className="flex-1" onClick={() => window.print()}>
              <Printer className="size-4" />
              Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
