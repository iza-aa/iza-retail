"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldAlert, Check, X } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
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
import type { WriteOff } from "@/lib/types";

const REASON_LABEL: Record<string, string> = {
  expired: "Kadaluarsa",
  damaged: "Rusak",
  other: "Lainnya",
};

// docs/05-UI-FLOWS.md §4 "Approval queue" — Kepala Cabang only approves
// write-offs reported at their own branch (transfers/restock requests are
// approved by Kepala Gudang at the source warehouse, see
// docs/02-BUSINESS-RULES.md §5, not here).
export default function BranchApprovalsPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [items, setItems] = useState<WriteOff[]>([]);
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const [reporterNames, setReporterNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<WriteOff | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    if (!user?.branch_id) return;
    setLoading(true);
    const supabase = createClient();

    const { data: writeOffs } = await supabase
      .from("write_offs")
      .select("*")
      .eq("location_type", "branch")
      .eq("location_id", user.branch_id)
      .eq("status", "pending_approval")
      .order("created_at", { ascending: false });

    const list = (writeOffs as WriteOff[]) ?? [];
    setItems(list);

    const productIds = [...new Set(list.map((w) => w.product_id))];
    const reporterIds = [...new Set(list.map((w) => w.reported_by))];

    const [productsRes, usersRes] = await Promise.all([
      productIds.length
        ? supabase.from("products").select("id, name").in("id", productIds)
        : Promise.resolve({ data: [] }),
      reporterIds.length
        ? supabase.from("users").select("id, name").in("id", reporterIds)
        : Promise.resolve({ data: [] }),
    ]);

    setProductNames(
      Object.fromEntries((productsRes.data ?? []).map((p: { id: string; name: string }) => [p.id, p.name])),
    );
    setReporterNames(
      Object.fromEntries((usersRes.data ?? []).map((u: { id: string; name: string }) => [u.id, u.name])),
    );
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, [user]);

  async function decide(decision: "approve" | "reject") {
    if (!selected || !user) return;
    setSubmitting(true);
    const supabase = createClient();

    // Real side effects (stock decrement, journal entry, notify reporter)
    // live server-side in supabase/functions/respond-approval — it already
    // exists and matches this exact request shape, so we call it directly
    // rather than faking the status update from the client.
    const { error } = await supabase.functions.invoke("respond-approval", {
      body: {
        entity_id: selected.id,
        type: "write_off",
        decision,
        approved_by: user.id,
        note: note.trim() || undefined,
      },
    });

    setSubmitting(false);

    if (error) {
      toast.error("Gagal memproses approval", {
        description: error.message ?? "Edge Function 'respond-approval' belum bisa dihubungi.",
      });
      return;
    }

    toast.success(decision === "approve" ? "Write-off disetujui" : "Write-off ditolak");
    setSelected(null);
    setNote("");
    load();
  }

  return (
    <AppShell title="Approval">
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
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Write-off Menunggu Persetujuan</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-40 w-full" />
            ) : items.length === 0 ? (
              <p className="text-sm text-muted-foreground">Tidak ada write-off yang menunggu approval.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pelapor</TableHead>
                    <TableHead>Produk</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead>Alasan</TableHead>
                    <TableHead className="text-right">Est. Kerugian</TableHead>
                    <TableHead>Tanggal</TableHead>
                    <TableHead className="w-24" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((w) => (
                    <TableRow key={w.id}>
                      <TableCell>{reporterNames[w.reported_by] ?? "—"}</TableCell>
                      <TableCell className="font-medium">
                        {productNames[w.product_id] ?? "—"}
                      </TableCell>
                      <TableCell className="text-right font-mono">{formatNumber(w.quantity)}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{REASON_LABEL[w.reason] ?? w.reason}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {formatIDR(w.estimated_loss_value)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDateTime(w.created_at)}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelected(w);
                            setNote("");
                          }}
                        >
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
      )}

      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>Detail Write-off</SheetTitle>
              </SheetHeader>
              <div className="flex-1 space-y-3 overflow-y-auto px-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pelapor</span>
                  <span>{reporterNames[selected.reported_by] ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Produk</span>
                  <span className="font-medium">{productNames[selected.product_id] ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Qty</span>
                  <span className="font-mono">{formatNumber(selected.quantity)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Alasan</span>
                  <span>{REASON_LABEL[selected.reason] ?? selected.reason}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Estimasi Kerugian</span>
                  <span className="font-mono">{formatIDR(selected.estimated_loss_value)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tanggal Lapor</span>
                  <span>{formatDateTime(selected.created_at)}</span>
                </div>
                <div className="space-y-1.5 pt-2">
                  <Label>Catatan (opsional)</Label>
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Catatan untuk pelapor..."
                    rows={3}
                  />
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
                      <AlertDialogDescription>
                        Pelapor akan menerima notifikasi bahwa laporan ini ditolak. Tindakan ini
                        tidak mengubah stok.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Batal</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => decide("reject")}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/80"
                      >
                        Ya, Tolak
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <Button onClick={() => decide("approve")} disabled={submitting}>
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
