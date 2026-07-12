"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ScanLine, MapPin, Check } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { QrScannerDialog } from "@/components/shared/qr-scanner-dialog";
import { createClient } from "@/lib/supabase/client";
import { parseQrPayload } from "@/lib/batch-code";
import type { QrBatchPayload } from "@/lib/types";

interface ScannedBatch {
  payload: QrBatchPayload;
  productName: string;
}

interface PutawayLogEntry {
  batchCode: string;
  productName: string;
  rak: string;
  at: string;
}

// docs/05-UI-FLOWS.md §3 "Put-away: scan QR batch → catat lokasi rak
// (opsional)" + docs/05b-UI-SPEC.md §4. There is no `rak`/shelf-location
// column anywhere in supabase/migrations/0001_init.sql — the schema has no
// backing table for shelf position, so this screen is intentionally
// UI-only feedback (scan confirms the batch is real/known, optional rak
// text is just logged client-side for the staff member's own reference).
// If warehouse-level rak tracking becomes a real requirement, it needs a
// new column/table added to the schema first (out of scope here — the app/
// directory is the only surface this task touches).
export default function PutawayPage() {
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanned, setScanned] = useState<ScannedBatch | null>(null);
  const [rak, setRak] = useState("");
  const [log, setLog] = useState<PutawayLogEntry[]>([]);
  const [looking, setLooking] = useState(false);

  async function handleScan(raw: string) {
    const payload = parseQrPayload(raw);
    if (!payload) {
      toast.error("QR tidak dikenali", { description: "Format bukan label batch Azza." });
      return;
    }

    setLooking(true);
    const supabase = createClient();
    const { data: product } = await supabase
      .from("products")
      .select("name")
      .eq("id", payload.product_id)
      .maybeSingle();
    setLooking(false);

    setScanned({ payload, productName: product?.name ?? "(produk tidak ditemukan)" });
    setRak("");
    toast.success(`Batch ${payload.batch_code} terscan`);
  }

  function handleConfirm() {
    if (!scanned) return;
    setLog((prev) => [
      {
        batchCode: scanned.payload.batch_code,
        productName: scanned.productName,
        rak: rak.trim() || "(tidak dicatat)",
        at: new Date().toISOString(),
      },
      ...prev,
    ]);
    toast.success("Put-away tercatat");
    setScanned(null);
    setRak("");
  }

  return (
    <AppShell title="Put-away">
      <div className="mx-auto max-w-xl space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Scan Batch untuk Put-away</CardTitle>
            <CardDescription>
              Scan QR di karton, lalu catat posisi rak (opsional) sebagai pengingat lokal.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button
              type="button"
              size="lg"
              className="w-full"
              onClick={() => setScannerOpen(true)}
              disabled={looking}
            >
              <ScanLine className="size-4" />
              Scan QR Batch
            </Button>

            {scanned && (
              <div className="space-y-3 border p-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">{scanned.productName}</p>
                  <p className="font-mono text-sm text-muted-foreground">{scanned.payload.batch_code}</p>
                  <p className="font-mono text-xs text-muted-foreground">Exp: {scanned.payload.expiry_date}</p>
                </div>
                <div className="space-y-1.5">
                  <Label>Lokasi Rak (opsional)</Label>
                  <Input
                    placeholder="mis. Freezer A-3"
                    value={rak}
                    onChange={(e) => setRak(e.target.value)}
                  />
                </div>
                <Button type="button" className="w-full" onClick={handleConfirm}>
                  <Check className="size-4" />
                  Simpan Put-away
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {log.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Riwayat Sesi Ini</CardTitle>
              <CardDescription>Catatan lokal, belum tersimpan ke server (tidak ada tabel rak).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {log.map((entry, i) => (
                <div key={i} className="flex items-center justify-between border-b py-2 last:border-0">
                  <div>
                    <p className="text-sm">{entry.productName}</p>
                    <p className="font-mono text-xs text-muted-foreground">{entry.batchCode}</p>
                  </div>
                  <Badge variant="outline">
                    <MapPin className="size-3" />
                    {entry.rak}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      <QrScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan QR Batch"
        description="Arahkan kamera ke label QR pada karton yang akan disimpan."
        onScan={handleScan}
      />
    </AppShell>
  );
}
