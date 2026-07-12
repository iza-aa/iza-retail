"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldAlert, Check, X } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatNumber, formatDateTime } from "@/lib/format";
import type { WriteOff, Transfer } from "@/lib/types";

const REASON_LABEL: Record<string, string> = {
  expired: "Kadaluarsa",
  damaged: "Rusak",
  other: "Lainnya",
};

// docs/05-UI-FLOWS.md §5 "Approval queue (opsional turun tangan langsung)".
//
// docs/02-BUSINESS-RULES.md §5 / docs/08-OPEN-DECISIONS.md #1: escalation to
// Owner is meant to trigger only above `write_off_escalation_threshold`, but
// that threshold is null/unset by default (owner hasn't decided a number
// yet). So instead of filtering, this page falls back to full visibility —
// owner can see & act on EVERY pending write-off/transfer, which is already
// correct per the RBAC matrix ("Owner: lihat semua"). Once the owner sets a
// real threshold, this should filter to `estimated_loss_value >= threshold`.
export default function OwnerApprovalsPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [writeOffs, setWriteOffs] = useState<WriteOff[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const [userNames, setUserNames] = useState<Record<string, string>>({});
  const [locationNames, setLocationNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const [selectedWriteOff, setSelectedWriteOff] = useState<WriteOff | null>(null);
  const [selectedTransfer, setSelectedTransfer] = useState<Transfer | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    setLoading(true);
    const supabase = createClient();

    const [writeOffsRes, transfersRes] = await Promise.all([
      supabase.from("write_offs").select("*").eq("status", "pending_approval").order("created_at", { ascending: false }),
      supabase.from("transfers").select("*").eq("status", "pending_approval").order("created_at", { ascending: false }),
    ]);

    const woList = (writeOffsRes.data as WriteOff[]) ?? [];
    const trList = (transfersRes.data as Transfer[]) ?? [];
    setWriteOffs(woList);
    setTransfers(trList);

    const productIds = [...new Set([...woList.map((w) => w.product_id), ...trList.map((t) => t.product_id)])];
    const reporterIds = [...new Set([...woList.map((w) => w.reported_by), ...trList.map((t) => t.requested_by)])];
    const branchIds = [
      ...new Set([
        ...woList.filter((w) => w.location_type === "branch").map((w) => w.location_id),
        ...trList.filter((t) => t.from_location_type === "branch").map((t) => t.from_location_id),
        ...trList.filter((t) => t.to_location_type === "branch").map((t) => t.to_location_id),
      ]),
    ];
    const warehouseIds = [
      ...new Set([
        ...woList.filter((w) => w.location_type === "warehouse").map((w) => w.location_id),
        ...trList.filter((t) => t.from_location_type === "warehouse").map((t) => t.from_location_id),
        ...trList.filter((t) => t.to_location_type === "warehouse").map((t) => t.to_location_id),
      ]),
    ];

    const [productsRes, usersRes, branchesRes, warehousesRes] = await Promise.all([
      productIds.length ? supabase.from("products").select("id, name").in("id", productIds) : Promise.resolve({ data: [] }),
      reporterIds.length ? supabase.from("users").select("id, name").in("id", reporterIds) : Promise.resolve({ data: [] }),
      branchIds.length ? supabase.from("branches").select("id, name").in("id", branchIds) : Promise.resolve({ data: [] }),
      warehouseIds.length ? supabase.from("warehouses").select("id, name").in("id", warehouseIds) : Promise.resolve({ data: [] }),
    ]);

    setProductNames(Object.fromEntries((productsRes.data ?? []).map((p: { id: string; name: string }) => [p.id, p.name])));
    setUserNames(Object.fromEntries((usersRes.data ?? []).map((u: { id: string; name: string }) => [u.id, u.name])));
    setLocationNames({
      ...Object.fromEntries((branchesRes.data ?? []).map((b: { id: string; name: string }) => [`branch:${b.id}`, b.name])),
      ...Object.fromEntries((warehousesRes.data ?? []).map((w: { id: string; name: string }) => [`warehouse:${w.id}`, w.name])),
    });
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  async function decideWriteOff(decision: "approve" | "reject") {
    if (!selectedWriteOff || !user) return;
    setSubmitting(true);
    const supabase = createClient();
    // supabase/functions/respond-approval does the real stock/journal side
    // effects — see app/branch/approvals/page.tsx for the same pattern.
    const { error } = await supabase.functions.invoke("respond-approval", {
      body: { entity_id: selectedWriteOff.id, type: "write_off", decision, approved_by: user.id, note: note.trim() || undefined },
    });
    setSubmitting(false);
    if (error) {
      toast.error("Gagal memproses approval", { description: error.message });
      return;
    }
    toast.success(decision === "approve" ? "Write-off disetujui" : "Write-off ditolak");
    setSelectedWriteOff(null);
    setNote("");
    load();
  }

  async function decideTransfer(decision: "approve" | "reject") {
    if (!selectedTransfer || !user) return;
    setSubmitting(true);
    const supabase = createClient();
    const { error } = await supabase.functions.invoke("respond-approval", {
      body: { entity_id: selectedTransfer.id, type: "transfer", decision, approved_by: user.id, note: note.trim() || undefined },
    });
    setSubmitting(false);
    if (error) {
      toast.error("Gagal memproses approval", { description: error.message });
      return;
    }
    toast.success(decision === "approve" ? "Transfer disetujui" : "Transfer ditolak");
    setSelectedTransfer(null);
    setNote("");
    load();
  }

  const locName = (type: string, id: string) => locationNames[`${type}:${id}`] ?? "—";

  return (
    <AppShell title="Approval">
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
      ) : (
        <Tabs defaultValue="write_offs">
          <TabsList>
            <TabsTrigger value="write_offs">Write-off ({writeOffs.length})</TabsTrigger>
            <TabsTrigger value="transfers">Transfer ({transfers.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="write_offs" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Semua Write-off Menunggu Persetujuan</CardTitle>
                <CardDescription>
                  Threshold eskalasi otomatis belum ditentukan owner — daftar ini menampilkan semua
                  lokasi (fallback visibilitas penuh, docs/08-OPEN-DECISIONS.md #1).
                </CardDescription>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <Skeleton className="h-40 w-full" />
                ) : writeOffs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada write-off yang menunggu approval.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Lokasi</TableHead>
                        <TableHead>Pelapor</TableHead>
                        <TableHead>Produk</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead>Alasan</TableHead>
                        <TableHead className="text-right">Est. Kerugian</TableHead>
                        <TableHead className="w-24" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {writeOffs.map((w) => (
                        <TableRow key={w.id}>
                          <TableCell>
                            {w.location_type === "branch" ? "Toko" : "Gudang"}: {locName(w.location_type, w.location_id)}
                          </TableCell>
                          <TableCell>{userNames[w.reported_by] ?? "—"}</TableCell>
                          <TableCell className="font-medium">{productNames[w.product_id] ?? "—"}</TableCell>
                          <TableCell className="text-right font-mono">{formatNumber(w.quantity)}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{REASON_LABEL[w.reason] ?? w.reason}</Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(w.estimated_loss_value)}</TableCell>
                          <TableCell>
                            <Button variant="outline" size="sm" onClick={() => { setSelectedWriteOff(w); setNote(""); }}>
                              Detail
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="transfers" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Semua Transfer Menunggu Persetujuan</CardTitle>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <Skeleton className="h-40 w-full" />
                ) : transfers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Tidak ada transfer yang menunggu approval.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Diminta oleh</TableHead>
                        <TableHead>Produk</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead>Dari</TableHead>
                        <TableHead>Ke</TableHead>
                        <TableHead className="w-24" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {transfers.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell>{userNames[t.requested_by] ?? "—"}</TableCell>
                          <TableCell className="font-medium">{productNames[t.product_id] ?? "—"}</TableCell>
                          <TableCell className="text-right font-mono">{formatNumber(t.requested_qty)}</TableCell>
                          <TableCell>
                            {t.from_location_type === "branch" ? "Toko" : "Gudang"}: {locName(t.from_location_type, t.from_location_id)}
                          </TableCell>
                          <TableCell>
                            {t.to_location_type === "branch" ? "Toko" : "Gudang"}: {locName(t.to_location_type, t.to_location_id)}
                          </TableCell>
                          <TableCell>
                            <Button variant="outline" size="sm" onClick={() => { setSelectedTransfer(t); setNote(""); }}>
                              Detail
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      <Sheet open={!!selectedWriteOff} onOpenChange={(open) => !open && setSelectedWriteOff(null)}>
        <SheetContent>
          {selectedWriteOff && (
            <>
              <SheetHeader>
                <SheetTitle>Detail Write-off</SheetTitle>
              </SheetHeader>
              <div className="flex-1 space-y-3 overflow-y-auto px-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Lokasi</span>
                  <span>{locName(selectedWriteOff.location_type, selectedWriteOff.location_id)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pelapor</span>
                  <span>{userNames[selectedWriteOff.reported_by] ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Produk</span>
                  <span className="font-medium">{productNames[selectedWriteOff.product_id] ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Qty</span>
                  <span className="font-mono">{formatNumber(selectedWriteOff.quantity)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Estimasi Kerugian</span>
                  <span className="font-mono">{formatIDR(selectedWriteOff.estimated_loss_value)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tanggal Lapor</span>
                  <span>{formatDateTime(selectedWriteOff.created_at)}</span>
                </div>
                <div className="space-y-1.5 pt-2">
                  <Label>Catatan (opsional)</Label>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
                </div>
              </div>
              <SheetFooter className="flex-row justify-end gap-2">
                <AlertDialog>
                  <AlertDialogTrigger render={
                    <Button variant="destructive" disabled={submitting}>
                      <X className="size-4" />
                      Tolak
                    </Button>
                  } />
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Tolak write-off ini?</AlertDialogTitle>
                      <AlertDialogDescription>Pelapor akan menerima notifikasi penolakan.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Batal</AlertDialogCancel>
                      <AlertDialogAction onClick={() => decideWriteOff("reject")} className="bg-destructive text-destructive-foreground hover:bg-destructive/80">
                        Ya, Tolak
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <Button onClick={() => decideWriteOff("approve")} disabled={submitting}>
                  <Check className="size-4" />
                  Setujui
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={!!selectedTransfer} onOpenChange={(open) => !open && setSelectedTransfer(null)}>
        <SheetContent>
          {selectedTransfer && (
            <>
              <SheetHeader>
                <SheetTitle>Detail Transfer</SheetTitle>
              </SheetHeader>
              <div className="flex-1 space-y-3 overflow-y-auto px-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Diminta oleh</span>
                  <span>{userNames[selectedTransfer.requested_by] ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Produk</span>
                  <span className="font-medium">{productNames[selectedTransfer.product_id] ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Qty Diminta</span>
                  <span className="font-mono">{formatNumber(selectedTransfer.requested_qty)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Dari</span>
                  <span>{locName(selectedTransfer.from_location_type, selectedTransfer.from_location_id)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Ke</span>
                  <span>{locName(selectedTransfer.to_location_type, selectedTransfer.to_location_id)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tanggal</span>
                  <span>{formatDateTime(selectedTransfer.created_at)}</span>
                </div>
                {selectedTransfer.notes && (
                  <div className="space-y-1">
                    <span className="text-muted-foreground">Catatan Pemohon</span>
                    <p>{selectedTransfer.notes}</p>
                  </div>
                )}
                <div className="space-y-1.5 pt-2">
                  <Label>Catatan (opsional)</Label>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
                </div>
              </div>
              <SheetFooter className="flex-row justify-end gap-2">
                <AlertDialog>
                  <AlertDialogTrigger render={
                    <Button variant="destructive" disabled={submitting}>
                      <X className="size-4" />
                      Tolak
                    </Button>
                  } />
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Tolak transfer ini?</AlertDialogTitle>
                      <AlertDialogDescription>Pemohon akan menerima notifikasi penolakan.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Batal</AlertDialogCancel>
                      <AlertDialogAction onClick={() => decideTransfer("reject")} className="bg-destructive text-destructive-foreground hover:bg-destructive/80">
                        Ya, Tolak
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <Button onClick={() => decideTransfer("approve")} disabled={submitting}>
                  <Check className="size-4" />
                  Setujui
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </AppShell>
  );
}
