"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldOff, ArrowLeftRight, Trash2 } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatNumber, formatDateTime } from "@/lib/format";
import type { WriteOffReason } from "@/lib/types";

interface ApprovalItem {
  id: string;
  entityType: "transfer" | "write_off";
  productName: string;
  qty: number;
  reporterName: string;
  detail: string; // destination label (transfer) or reason label (write_off)
  reason: WriteOffReason | null;
  createdAt: string;
}

const REASON_LABEL: Record<WriteOffReason, string> = {
  expired: "Kadaluarsa",
  damaged: "Rusak",
  other: "Lainnya",
};

// docs/05-UI-FLOWS.md §4 "Approval queue" + docs/05b-UI-SPEC.md §5 +
// docs/11-ACCEPTANCE-CRITERIA.md "Approval Flow". kepala_gudang only — the
// nav already hides this link for staf_gudang (lib/nav-config.ts), but the
// page itself must also refuse, since the URL is still reachable directly.
export default function WarehouseApprovalsPage() {
  const { user } = useCurrentUser();
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ApprovalItem | null>(null);
  const [notes, setNotes] = useState("");
  const [deciding, setDeciding] = useState(false);

  useEffect(() => {
    if (!user?.warehouse_id) return;
    let active = true;

    async function load() {
      setLoading(true);
      const supabase = createClient();
      const wh = user!.warehouse_id as string;

      const [{ data: branches }, { data: warehouses }, { data: transfers }, { data: writeOffs }] =
        await Promise.all([
          supabase.from("branches").select("id, name"),
          supabase.from("warehouses").select("id, name"),
          supabase
            .from("transfers")
            .select(
              "id, requested_qty, created_at, to_location_type, to_location_id, products(name), requester:users!requested_by(name)",
            )
            .eq("from_location_type", "warehouse")
            .eq("from_location_id", wh)
            .eq("status", "pending_approval"),
          supabase
            .from("write_offs")
            .select("id, quantity, reason, created_at, products(name), reporter:users!reported_by(name)")
            .eq("location_type", "warehouse")
            .eq("location_id", wh)
            .eq("status", "pending_approval"),
        ]);

      if (!active) return;

      const locationName = (type: string, id: string) =>
        type === "branch"
          ? (branches ?? []).find((b) => b.id === id)?.name
          : (warehouses ?? []).find((w) => w.id === id)?.name;

      type TransferRow = {
        id: string;
        requested_qty: number;
        created_at: string;
        to_location_type: "warehouse" | "branch";
        to_location_id: string;
        products: { name: string } | null;
        requester: { name: string } | null;
      };
      type WriteOffRow = {
        id: string;
        quantity: number;
        reason: WriteOffReason;
        created_at: string;
        products: { name: string } | null;
        reporter: { name: string } | null;
      };

      const transferItems: ApprovalItem[] = ((transfers ?? []) as unknown as TransferRow[]).map((t) => ({
        id: t.id,
        entityType: "transfer",
        productName: t.products?.name ?? "—",
        qty: t.requested_qty,
        reporterName: t.requester?.name ?? "—",
        detail: `→ ${locationName(t.to_location_type, t.to_location_id) ?? "lokasi tidak dikenal"}`,
        reason: null,
        createdAt: t.created_at,
      }));

      const writeOffItems: ApprovalItem[] = ((writeOffs ?? []) as unknown as WriteOffRow[]).map((w) => ({
        id: w.id,
        entityType: "write_off",
        productName: w.products?.name ?? "—",
        qty: w.quantity,
        reporterName: w.reporter?.name ?? "—",
        detail: REASON_LABEL[w.reason],
        reason: w.reason,
        createdAt: w.created_at,
      }));

      setItems(
        [...transferItems, ...writeOffItems].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        ),
      );
      setLoading(false);
    }

    load();
    return () => {
      active = false;
    };
  }, [user]);

  // Approve/reject routes through the respond-approval Edge Function
  // (supabase/functions/respond-approval) rather than a direct client-side
  // `.update()`. This is not just "the safer choice" — 0002_rls.sql defines
  // NO client UPDATE policy at all on `transfers`/`write_offs` (approve/
  // reject is service-role-only by design, see that migration's file
  // header), so a direct client update would be silently blocked by RLS
  // (0 rows affected, no thrown error) and would also skip the final FEFO
  // re-allocation + stock_movements + journal generation that function
  // performs. Calling the already-built Edge Function is the only path
  // that actually works here.
  async function decide(item: ApprovalItem, decision: "approve" | "reject") {
    if (!user) return;
    setDeciding(true);
    const supabase = createClient();
    const { data, error } = await supabase.functions.invoke("respond-approval", {
      body: {
        entity_id: item.id,
        type: item.entityType,
        decision,
        approved_by: user.id,
      },
    });
    setDeciding(false);

    if (error) {
      toast.error("Gagal memproses keputusan", { description: error.message });
      return;
    }
    if (data?.error) {
      toast.error("Gagal memproses keputusan", { description: String(data.error) });
      return;
    }

    toast.success(decision === "approve" ? "Disetujui" : "Ditolak");
    setSelected(null);
    setNotes("");
    setItems((prev) => prev.filter((i) => i.id !== item.id));
  }

  if (user && user.role !== "kepala_gudang") {
    return (
      <AppShell title="Approval">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldOff />
            </EmptyMedia>
            <EmptyTitle>Tidak ada akses</EmptyTitle>
            <EmptyDescription>Halaman ini khusus untuk Kepala Gudang.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </AppShell>
    );
  }

  return (
    <AppShell title="Approval">
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              Tidak ada transfer atau write-off yang menunggu persetujuan.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tipe</TableHead>
                  <TableHead>Pelapor</TableHead>
                  <TableHead>Produk</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Alasan / Tujuan</TableHead>
                  <TableHead>Tanggal</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow
                    key={`${item.entityType}-${item.id}`}
                    className="cursor-pointer"
                    onClick={() => setSelected(item)}
                  >
                    <TableCell>
                      <Badge variant="outline">
                        {item.entityType === "transfer" ? (
                          <ArrowLeftRight className="size-3" />
                        ) : (
                          <Trash2 className="size-3" />
                        )}
                        {item.entityType === "transfer" ? "Transfer" : "Write-off"}
                      </Badge>
                    </TableCell>
                    <TableCell>{item.reporterName}</TableCell>
                    <TableCell className="font-medium">{item.productName}</TableCell>
                    <TableCell className="text-right font-mono">{formatNumber(item.qty)}</TableCell>
                    <TableCell>{item.detail}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {formatDateTime(item.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {selected.entityType === "transfer" ? "Detail Transfer" : "Detail Write-off"}
                </SheetTitle>
                <SheetDescription>Tinjau lalu setujui atau tolak permintaan ini.</SheetDescription>
              </SheetHeader>
              <div className="flex-1 space-y-4 overflow-y-auto px-4">
                <div>
                  <p className="text-xs text-muted-foreground">Pelapor</p>
                  <p className="text-sm font-medium">{selected.reporterName}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Produk</p>
                  <p className="text-sm font-medium">{selected.productName}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Qty</p>
                  <p className="font-mono text-sm">{formatNumber(selected.qty)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {selected.entityType === "transfer" ? "Tujuan" : "Alasan"}
                  </p>
                  <p className="text-sm">{selected.detail}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Tanggal Diajukan</p>
                  <p className="font-mono text-sm">{formatDateTime(selected.createdAt)}</p>
                </div>
                <div className="space-y-1.5">
                  <Label>Catatan (opsional)</Label>
                  <Textarea
                    placeholder="Catatan untuk pelapor..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Catatan ini belum diteruskan ke backend — respond-approval saat ini belum menerima
                    parameter notes.
                  </p>
                </div>
              </div>
              <SheetFooter className="flex-row">
                <AlertDialog>
                  <AlertDialogTrigger render={
                    <Button variant="destructive" className="flex-1" disabled={deciding}>
                      Tolak
                    </Button>
                  } />
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Tolak permintaan ini?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {selected.productName} &middot; {formatNumber(selected.qty)} unit. Pelapor akan
                        menerima notifikasi penolakan.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Batal</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={() => decide(selected, "reject")}
                      >
                        Ya, Tolak
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <Button className="flex-1" disabled={deciding} onClick={() => decide(selected, "approve")}>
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
