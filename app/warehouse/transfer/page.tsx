"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Search, ScanLine, Send, CheckCircle2 } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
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
import { allocateFefo, type FefoCandidateBatch } from "@/lib/fefo";
import { parseQrPayload } from "@/lib/batch-code";
import { formatNumber, formatDate } from "@/lib/format";
import type { LocationType } from "@/lib/types";

interface ProductOption {
  value: string;
  label: string;
}

interface DestinationOption {
  value: string; // `${type}:${id}`
  label: string;
  type: LocationType;
  id: string;
}

interface AllocationDisplay {
  batch_id: string;
  qty: number;
  batch_code: string;
  expiry_date: string;
}

// docs/05-UI-FLOWS.md §3 "Picking untuk Transfer" + docs/05b-UI-SPEC.md §4 +
// docs/02-BUSINESS-RULES.md §3/§5. FEFO preview is computed client-side with
// lib/fefo.ts (same algorithm as the server, used here only for display —
// the authoritative allocation is re-run by supabase/functions/respond-approval
// at approve time, since stock can change between picking and approval).
export default function TransferPickingPage() {
  const { user } = useCurrentUser();
  const [destinations, setDestinations] = useState<DestinationOption[]>([]);
  const [destination, setDestination] = useState<string>("");
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null);
  const [qty, setQty] = useState("");

  const [checking, setChecking] = useState(false);
  const [allocations, setAllocations] = useState<AllocationDisplay[] | null>(null);
  const [shortfall, setShortfall] = useState(0);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [confirmedScan, setConfirmedScan] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!user?.warehouse_id) return;
    async function load() {
      const supabase = createClient();
      const [{ data: branches }, { data: warehouses }, { data: prods }] = await Promise.all([
        supabase.from("branches").select("id, name").eq("is_active", true).order("name"),
        supabase.from("warehouses").select("id, name").eq("is_active", true).order("name"),
        supabase.from("products").select("id, name, sku").eq("is_active", true).order("name"),
      ]);

      const opts: DestinationOption[] = [
        ...(branches ?? []).map((b) => ({
          value: `branch:${b.id}`,
          label: `Toko — ${b.name}`,
          type: "branch" as LocationType,
          id: b.id,
        })),
        ...(warehouses ?? [])
          .filter((w) => w.id !== user!.warehouse_id)
          .map((w) => ({
            value: `warehouse:${w.id}`,
            label: `Gudang — ${w.name}`,
            type: "warehouse" as LocationType,
            id: w.id,
          })),
      ];
      setDestinations(opts);
      setProducts((prods ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` })));
    }
    load();
  }, [user]);

  function resetPickingState() {
    setAllocations(null);
    setShortfall(0);
    setConfirmedScan(false);
  }

  async function handleCheckRecommendation() {
    if (!user?.warehouse_id) return;
    if (!selectedProduct) {
      toast.error("Pilih produk terlebih dahulu");
      return;
    }
    const qtyNum = Number(qty);
    if (!qtyNum || qtyNum <= 0) {
      toast.error("Qty harus lebih dari 0");
      return;
    }
    if (!destination) {
      toast.error("Pilih tujuan transfer terlebih dahulu");
      return;
    }

    setChecking(true);
    resetPickingState();
    const supabase = createClient();
    const { data, error } = await supabase
      .from("stock")
      .select("batch_id, quantity, batches(batch_code, expiry_date)")
      .eq("product_id", selectedProduct.value)
      .eq("location_type", "warehouse")
      .eq("location_id", user.warehouse_id)
      .gt("quantity", 0);
    setChecking(false);

    if (error) {
      toast.error("Gagal mengambil data stok", { description: error.message });
      return;
    }

    const rows = (data ?? []) as unknown as {
      batch_id: string;
      quantity: number;
      batches: { batch_code: string; expiry_date: string } | null;
    }[];

    const candidates: FefoCandidateBatch[] = rows.map((r) => ({
      batch_id: r.batch_id,
      quantity: r.quantity,
      expiry_date: r.batches?.expiry_date ?? "9999-12-31",
    }));
    const infoByBatch = new Map(rows.map((r) => [r.batch_id, r.batches]));

    const result = allocateFefo(candidates, qtyNum);
    setAllocations(
      result.allocations.map((a) => ({
        batch_id: a.batch_id,
        qty: a.qty,
        batch_code: infoByBatch.get(a.batch_id)?.batch_code ?? "—",
        expiry_date: infoByBatch.get(a.batch_id)?.expiry_date ?? "—",
      })),
    );
    setShortfall(result.shortfall);
  }

  function handleScan(raw: string) {
    const payload = parseQrPayload(raw);
    if (!payload) {
      toast.error("QR tidak dikenali");
      return;
    }
    const match = allocations?.some((a) => a.batch_id === payload.batch_id);
    if (!match) {
      toast.error("Batch tidak sesuai rekomendasi FEFO", {
        description: "Scan salah satu batch yang direkomendasikan di atas.",
      });
      return;
    }
    setConfirmedScan(true);
    toast.success(`Batch ${payload.batch_code} sesuai rekomendasi`);
  }

  async function handleSubmit() {
    if (!user?.warehouse_id || !selectedProduct || !allocations) return;
    const dest = destinations.find((d) => d.value === destination);
    if (!dest) {
      toast.error("Tujuan transfer tidak valid");
      return;
    }

    setSubmitting(true);
    const supabase = createClient();

    // RLS (0002_rls.sql, transfers_insert_scoped) allows staf_gudang/
    // kepala_gudang to insert their own warehouse's pending transfer
    // directly — approve/reject stays server-only (see approvals page).
    // No stock_movements written here: stock only moves once
    // supabase/functions/respond-approval re-runs FEFO and approves.
    const { data: inserted, error } = await supabase
      .from("transfers")
      .insert({
        product_id: selectedProduct.value,
        from_location_type: "warehouse",
        from_location_id: user.warehouse_id,
        to_location_type: dest.type,
        to_location_id: dest.id,
        requested_qty: Number(qty),
        requested_by: user.id,
        status: "pending_approval",
      })
      .select("id")
      .single();

    setSubmitting(false);

    if (error) {
      toast.error("Gagal mengajukan transfer", { description: error.message });
      return;
    }

    // Best-effort notification to Kepala Gudang — supabase/functions/
    // request-approval already exists and does the approver lookup +
    // in-app/WA dispatch (docs/11-ACCEPTANCE-CRITERIA.md "Approval Flow").
    // Fire-and-forget: notification delivery must never block the core
    // "transfer diajukan" success path.
    supabase.functions
      .invoke("request-approval", {
        body: { type: "transfer", entity_id: inserted.id, requested_by: user.id },
      })
      .catch(() => {});

    toast.success("Transfer diajukan, menunggu approval");
    setSelectedProduct(null);
    setQty("");
    setDestination("");
    resetPickingState();
  }

  return (
    <AppShell title="Picking / Transfer">
      <div className="mx-auto max-w-xl space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Picking untuk Transfer</CardTitle>
            <CardDescription>Sistem merekomendasikan batch FEFO (expired terdekat duluan).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>Tujuan</Label>
              <Select value={destination} onValueChange={(v) => { setDestination(v as string); resetPickingState(); }}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih toko / gudang tujuan" />
                </SelectTrigger>
                <SelectContent>
                  {destinations.map((d) => (
                    <SelectItem key={d.value} value={d.value}>
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Produk</Label>
              <Combobox
                items={products}
                value={selectedProduct}
                onValueChange={(v) => {
                  setSelectedProduct(v as ProductOption | null);
                  resetPickingState();
                }}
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

            <div className="space-y-1.5">
              <Label>Qty</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                className="font-mono"
                value={qty}
                onChange={(e) => {
                  setQty(e.target.value);
                  resetPickingState();
                }}
              />
            </div>

            <Button type="button" variant="outline" className="w-full" onClick={handleCheckRecommendation} disabled={checking}>
              <Search className="size-4" />
              {checking ? "Memeriksa..." : "Cek Rekomendasi"}
            </Button>

            {allocations && (
              <Alert variant={shortfall > 0 ? "destructive" : "default"}>
                <AlertTitle>
                  {shortfall > 0 ? "Stok tidak cukup" : "Rekomendasi FEFO — batch tertua diambil dulu"}
                </AlertTitle>
                <AlertDescription>
                  <div className="mt-2 space-y-1.5">
                    {allocations.length === 0 && <p>Tidak ada stok tersedia untuk produk ini.</p>}
                    {allocations.map((a) => (
                      <div key={a.batch_id} className="flex items-center justify-between font-mono text-xs">
                        <span>
                          {a.batch_code} (exp {formatDate(a.expiry_date)})
                        </span>
                        <span>{formatNumber(a.qty)} pack</span>
                      </div>
                    ))}
                    {shortfall > 0 && <p className="pt-1">Kurang {formatNumber(shortfall)} pack dari yang diminta.</p>}
                  </div>
                </AlertDescription>
              </Alert>
            )}

            {allocations && allocations.length > 0 && shortfall === 0 && (
              <div className="space-y-2">
                <Button
                  type="button"
                  variant={confirmedScan ? "outline" : "default"}
                  className="w-full"
                  onClick={() => setScannerOpen(true)}
                  disabled={confirmedScan}
                >
                  {confirmedScan ? <CheckCircle2 className="size-4" /> : <ScanLine className="size-4" />}
                  {confirmedScan ? "Batch Terkonfirmasi" : "Konfirmasi Scan"}
                </Button>
                <p className="text-xs text-muted-foreground">
                  Scan salah satu batch yang direkomendasikan di atas untuk konfirmasi fisik.
                </p>
              </div>
            )}

            <Button
              type="button"
              size="lg"
              className="w-full"
              onClick={handleSubmit}
              disabled={!confirmedScan || submitting || shortfall > 0}
            >
              <Send className="size-4" />
              {submitting ? "Mengajukan..." : "Ajukan Transfer"}
            </Button>
          </CardContent>
        </Card>
      </div>

      <QrScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Konfirmasi Batch"
        description="Scan salah satu batch yang direkomendasikan untuk mengkonfirmasi pengambilan fisik."
        onScan={handleScan}
      />
    </AppShell>
  );
}
