"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ScanLine, Send } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";
import { QrScannerDialog } from "@/components/shared/qr-scanner-dialog";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { parseQrPayload } from "@/lib/batch-code";
import { formatIDR, formatNumber } from "@/lib/format";
import type { WriteOffReason } from "@/lib/types";

interface BatchOption {
  value: string; // batch_id
  label: string;
  productId: string;
  productName: string;
  batchCode: string;
  stockQty: number;
  purchasePrice: number;
}

const REASON_LABEL: Record<WriteOffReason, string> = {
  expired: "Kadaluarsa",
  damaged: "Rusak",
  other: "Lainnya",
};

// docs/05-UI-FLOWS.md §3 "Write-off: scan QR batch (atau pilih manual) →
// input qty & alasan → submit untuk approval" + docs/11-ACCEPTANCE-CRITERIA.md.
export default function WarehouseWriteOffPage() {
  const { user } = useCurrentUser();
  const [batchOptions, setBatchOptions] = useState<BatchOption[]>([]);
  const [selected, setSelected] = useState<BatchOption | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<WriteOffReason | "">("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!user?.warehouse_id) return;
    async function load() {
      const supabase = createClient();
      const { data } = await supabase
        .from("stock")
        .select("batch_id, quantity, products(id, name), batches(batch_code, purchase_price)")
        .eq("location_type", "warehouse")
        .eq("location_id", user!.warehouse_id as string)
        .gt("quantity", 0);

      const rows = (data ?? []) as unknown as {
        batch_id: string;
        quantity: number;
        products: { id: string; name: string } | null;
        batches: { batch_code: string; purchase_price: number } | null;
      }[];

      setBatchOptions(
        rows
          .filter((r) => r.products && r.batches)
          .map((r) => ({
            value: r.batch_id,
            label: `${r.products!.name} — ${r.batches!.batch_code} (sisa ${r.quantity})`,
            productId: r.products!.id,
            productName: r.products!.name,
            batchCode: r.batches!.batch_code,
            stockQty: r.quantity,
            purchasePrice: r.batches!.purchase_price,
          })),
      );
    }
    load();
  }, [user]);

  function handleScan(raw: string) {
    const payload = parseQrPayload(raw);
    if (!payload) {
      toast.error("QR tidak dikenali");
      return;
    }
    const match = batchOptions.find((b) => b.value === payload.batch_id);
    if (!match) {
      toast.error("Batch tidak ditemukan di stok gudang ini", {
        description: "Gunakan pilihan manual di bawah jika QR rusak.",
      });
      return;
    }
    setSelected(match);
    toast.success(`Batch ${match.batchCode} terpilih`);
  }

  const qtyNum = Number(qty) || 0;
  const estimatedLoss = selected ? qtyNum * selected.purchasePrice : 0;

  async function handleSubmit() {
    if (!user?.warehouse_id) return;
    if (!selected) {
      toast.error("Pilih batch terlebih dahulu (scan atau manual)");
      return;
    }
    if (!qtyNum || qtyNum <= 0) {
      toast.error("Qty harus lebih dari 0");
      return;
    }
    if (qtyNum > selected.stockQty) {
      toast.error(`Qty melebihi stok batch ini (tersedia ${selected.stockQty})`);
      return;
    }
    if (!reason) {
      toast.error("Pilih alasan write-off");
      return;
    }

    setSubmitting(true);
    const supabase = createClient();

    // RLS (0002_rls.sql, write_offs_insert_scoped) allows staf_gudang/
    // kepala_gudang to insert a pending write_off for their own warehouse
    // directly. estimated_loss_value is intentionally omitted — a BEFORE
    // INSERT trigger (set_write_off_loss_value_trg) always recomputes it
    // server-side from qty * batches.purchase_price, so a client-supplied
    // value would be ignored/overwritten anyway (see 0001_init.sql).
    const { data: inserted, error } = await supabase
      .from("write_offs")
      .insert({
        product_id: selected.productId,
        batch_id: selected.value,
        location_type: "warehouse",
        location_id: user.warehouse_id,
        quantity: qtyNum,
        reason,
        reported_by: user.id,
        status: "pending_approval",
      })
      .select("id")
      .single();

    setSubmitting(false);

    if (error) {
      toast.error("Gagal mengajukan write-off", { description: error.message });
      return;
    }

    // Best-effort approval notification — see transfer page for the same
    // pattern; supabase/functions/request-approval already implements the
    // approver lookup + in-app/WA dispatch.
    supabase.functions
      .invoke("request-approval", {
        body: { type: "write_off", entity_id: inserted.id, requested_by: user.id },
      })
      .catch(() => {});

    toast.success("Write-off diajukan, menunggu approval");
    setSelected(null);
    setQty("");
    setReason("");
  }

  return (
    <AppShell title="Write-off">
      <div className="mx-auto max-w-xl space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Lapor Barang Rusak / Kadaluarsa</CardTitle>
            <CardDescription>Scan QR batch, atau pilih manual kalau label rusak/hilang.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button type="button" size="lg" className="w-full" onClick={() => setScannerOpen(true)}>
              <ScanLine className="size-4" />
              Scan QR Batch
            </Button>

            <div className="space-y-1.5">
              <Label>Atau pilih manual</Label>
              <Combobox
                items={batchOptions}
                value={selected}
                onValueChange={(v) => setSelected(v as BatchOption | null)}
              >
                <ComboboxInput placeholder="Cari produk atau kode batch..." />
                <ComboboxContent>
                  <ComboboxEmpty>Tidak ada batch ditemukan.</ComboboxEmpty>
                  <ComboboxList>
                    {(item: BatchOption) => (
                      <ComboboxItem key={item.value} value={item}>
                        {item.label}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
            </div>

            {selected && (
              <div className="space-y-3 border p-3">
                <div>
                  <p className="text-sm font-medium">{selected.productName}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {selected.batchCode} &middot; sisa stok {formatNumber(selected.stockQty)}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Qty</Label>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={selected.stockQty}
                      className="font-mono"
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Alasan</Label>
                    <Select value={reason} onValueChange={(v) => setReason(v as WriteOffReason)}>
                      <SelectTrigger className="w-full">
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
                </div>

                <div className="border bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">Estimasi Kerugian (at cost)</p>
                  <p className="font-mono text-lg font-semibold">{formatIDR(estimatedLoss)}</p>
                </div>
              </div>
            )}

            <Button type="button" size="lg" className="w-full" onClick={handleSubmit} disabled={submitting}>
              <Send className="size-4" />
              {submitting ? "Mengajukan..." : "Ajukan Write-off"}
            </Button>
          </CardContent>
        </Card>
      </div>

      <QrScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan QR Batch"
        description="Arahkan kamera ke label QR pada karton yang akan di-write-off."
        onScan={handleScan}
      />
    </AppShell>
  );
}
