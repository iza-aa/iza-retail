"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldAlert, Wallet, Send } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
import { formatIDR, formatDateTime } from "@/lib/format";
import { CHART_OF_ACCOUNTS } from "@/lib/types";
import type { PayablePayment } from "@/lib/types";

export default function OwnerPayablesPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [loading, setLoading] = useState(true);
  const [currentPayable, setCurrentPayable] = useState(0);
  const [payments, setPayments] = useState<PayablePayment[]>([]);

  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState<"kas" | "bank">("kas");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!user || user.role !== "owner") return;
    setLoading(true);
    const supabase = createClient();

    const [entriesRes, paymentsRes] = await Promise.all([
      supabase.from("journal_entries").select("id"),
      supabase.from("payable_payments").select("*").order("created_at", { ascending: false }).limit(50),
    ]);

    const entryIds = (entriesRes.data ?? []).map((e: { id: string }) => e.id);
    let balance = 0;
    if (entryIds.length > 0) {
      const { data: lines } = await supabase
        .from("journal_lines")
        .select("debit, credit")
        .eq("account_code", CHART_OF_ACCOUNTS.utangUsaha)
        .in("journal_entry_id", entryIds);
      for (const l of lines ?? []) {
        balance += Number(l.credit) - Number(l.debit);
      }
    }

    setCurrentPayable(balance);
    setPayments((paymentsRes.data as PayablePayment[]) ?? []);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const amountNum = Number(amount) || 0;
  const canSubmit = amountNum > 0 && amountNum <= currentPayable + 0.01 && !submitting;

  async function handleSubmit() {
    if (!user) return;
    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.functions.invoke("pay-payable", {
        body: {
          paid_by: user.id,
          amount: amountNum,
          payment_account: account,
          notes: notes.trim() || undefined,
        },
      });
      if (error) throw error;
      toast.success("Pembayaran tercatat");
      setAmount("");
      setNotes("");
      await load();
    } catch (err) {
      toast.error("Gagal mencatat pembayaran", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
    setSubmitting(false);
  }

  return (
    <AppShell title="Utang Usaha">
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
      ) : loading ? (
        <Skeleton className="h-96 w-full max-w-2xl" />
      ) : (
        <div className="max-w-2xl space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-normal text-muted-foreground">Sisa Utang Usaha</CardTitle>
              <Wallet className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="font-mono text-2xl font-semibold">{formatIDR(Math.max(currentPayable, 0))}</p>
              <p className="text-xs text-muted-foreground">
                Otomatis bertambah tiap goods receipt (docs/02 §2), dikurangi tiap pembayaran di bawah.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Catat Pembayaran</CardTitle>
              <CardDescription>Debit Utang Usaha, kredit Kas/Bank sesuai sumber dana.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Jumlah Dibayar</Label>
                <Input
                  type="number"
                  className="font-mono"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                />
                {amountNum > currentPayable && amountNum > 0 && (
                  <p className="text-xs text-destructive">Melebihi sisa utang saat ini.</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label>Sumber Dana</Label>
                <ToggleGroup value={[account]} onValueChange={(v) => setAccount((v[0] as "kas" | "bank") ?? "kas")}>
                  <ToggleGroupItem value="kas" className="h-9 px-4">
                    Kas
                  </ToggleGroupItem>
                  <ToggleGroupItem value="bank" className="h-9 px-4">
                    Bank
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              <div className="space-y-1.5">
                <Label>Catatan (opsional)</Label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Mis. nama supplier" />
              </div>
              <Button onClick={handleSubmit} disabled={!canSubmit}>
                <Send className="size-4" />
                {submitting ? "Menyimpan..." : "Catat Pembayaran"}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Riwayat Pembayaran</CardTitle>
            </CardHeader>
            <CardContent>
              {payments.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pembayaran tercatat.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Sumber</TableHead>
                      <TableHead>Catatan</TableHead>
                      <TableHead className="text-right">Jumlah</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payments.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="text-xs">{formatDateTime(p.created_at)}</TableCell>
                        <TableCell className="text-xs uppercase">{p.payment_account}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{p.notes ?? "—"}</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(p.amount)}</TableCell>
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
