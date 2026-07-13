"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Save, ShieldAlert, Landmark } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR } from "@/lib/format";
import { APP_SETTING_KEYS, CHART_OF_ACCOUNTS } from "@/lib/types";

// docs/08-OPEN-DECISIONS.md + docs/03-ARCHITECTURE.md §4 — every threshold
// here is intentionally configurable-not-hardcoded, per the open-decisions
// doc's instruction. `app_settings` is a plain key/value table
// (supabase/migrations/0001_init.sql), and `business_name` lives in its own
// singleton `business_profile` table (also per 0001_init.sql) rather than
// app_settings — docs/08 #3 explicitly allows either shape, the DB agent
// picked the structured-table option, so we read/write both here.
export default function OwnerSettingsPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [businessName, setBusinessName] = useState("");
  const [writeOffThreshold, setWriteOffThreshold] = useState("");
  const [transferThresholdQty, setTransferThresholdQty] = useState("");
  const [lowStockDefault, setLowStockDefault] = useState("");
  const [expiryAlertDays, setExpiryAlertDays] = useState("");

  const [openingBalanceLoading, setOpeningBalanceLoading] = useState(true);
  const [openingBalanceSet, setOpeningBalanceSet] = useState(false);
  const [openingBalanceLines, setOpeningBalanceLines] = useState<Record<string, number>>({});
  const [openingBalanceSaving, setOpeningBalanceSaving] = useState(false);
  const [obKas, setObKas] = useState("");
  const [obBank, setObBank] = useState("");
  const [obPersediaanGudang, setObPersediaanGudang] = useState("");
  const [obPersediaanToko, setObPersediaanToko] = useState("");
  const [obUtangUsaha, setObUtangUsaha] = useState("");

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const [settingsRes, profileRes] = await Promise.all([
        supabase.from("app_settings").select("*"),
        supabase.from("business_profile").select("*").maybeSingle(),
      ]);

      const byKey = new Map<string, string | null>(
        (settingsRes.data ?? []).map((s: { key: string; value: string | null }) => [s.key, s.value]),
      );

      setWriteOffThreshold(byKey.get(APP_SETTING_KEYS.writeOffEscalationThreshold) ?? "");
      setTransferThresholdQty(byKey.get(APP_SETTING_KEYS.transferApprovalThresholdQty) ?? "");
      setLowStockDefault(byKey.get(APP_SETTING_KEYS.lowStockThresholdDefault) ?? "");
      setExpiryAlertDays(byKey.get(APP_SETTING_KEYS.expiryAlertDaysBefore) ?? "14,7");
      setBusinessName(profileRes.data?.business_name ?? "Azza Frozen Food");
      setLoading(false);
    }
    load();
  }, []);

  const loadOpeningBalance = useCallback(async () => {
    setOpeningBalanceLoading(true);
    const supabase = createClient();
    const { data: entry } = await supabase
      .from("journal_entries")
      .select("id")
      .eq("reference_type", "opening_balance")
      .maybeSingle();

    if (entry) {
      const { data: lines } = await supabase
        .from("journal_lines")
        .select("account_code, debit, credit")
        .eq("journal_entry_id", entry.id);
      const byAccount: Record<string, number> = {};
      for (const l of lines ?? []) {
        byAccount[l.account_code] = Number(l.debit) || Number(l.credit) || 0;
      }
      setOpeningBalanceLines(byAccount);
      setOpeningBalanceSet(true);
    } else {
      setOpeningBalanceSet(false);
    }
    setOpeningBalanceLoading(false);
  }, []);

  useEffect(() => {
    loadOpeningBalance();
  }, [loadOpeningBalance]);

  async function handleSaveOpeningBalance() {
    if (!user) return;
    setOpeningBalanceSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.functions.invoke("set-opening-balance", {
        body: {
          created_by: user.id,
          kas: Number(obKas) || 0,
          bank: Number(obBank) || 0,
          persediaan_gudang: Number(obPersediaanGudang) || 0,
          persediaan_toko: Number(obPersediaanToko) || 0,
          utang_usaha: Number(obUtangUsaha) || 0,
        },
      });
      if (error) throw error;
      toast.success("Saldo awal tersimpan");
      await loadOpeningBalance();
    } catch (err) {
      toast.error("Gagal menyimpan saldo awal", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
    setOpeningBalanceSaving(false);
  }

  async function handleSave() {
    setSaving(true);
    const supabase = createClient();

    const upserts = [
      { key: APP_SETTING_KEYS.writeOffEscalationThreshold, value: writeOffThreshold.trim() || null },
      { key: APP_SETTING_KEYS.transferApprovalThresholdQty, value: transferThresholdQty.trim() || null },
      { key: APP_SETTING_KEYS.lowStockThresholdDefault, value: lowStockDefault.trim() || null },
      { key: APP_SETTING_KEYS.expiryAlertDaysBefore, value: expiryAlertDays.trim() || null },
    ];

    const { error: settingsError } = await supabase.from("app_settings").upsert(upserts);

    // business_profile is a singleton table (unique index on `(true)`) — read
    // existing id first so the upsert updates the one row instead of
    // colliding with the singleton constraint on insert.
    const { data: existingProfile } = await supabase
      .from("business_profile")
      .select("id")
      .maybeSingle();

    const { error: profileError } = await supabase.from("business_profile").upsert({
      ...(existingProfile?.id ? { id: existingProfile.id } : {}),
      business_name: businessName.trim() || "Azza Frozen Food",
      updated_at: new Date().toISOString(),
    });

    setSaving(false);

    if (settingsError || profileError) {
      toast.error("Gagal menyimpan pengaturan", {
        description: settingsError?.message ?? profileError?.message,
      });
      return;
    }

    toast.success("Pengaturan disimpan");
  }

  return (
    <AppShell title="Pengaturan">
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
            <CardHeader>
              <CardTitle className="text-base">Identitas Usaha</CardTitle>
              <CardDescription>Dipakai untuk header laporan & struk.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Nama Usaha</Label>
                <Input value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Threshold & Aturan</CardTitle>
              <CardDescription>
                Nilai di sini konfigurabel, tidak di-hardcode ke logika aplikasi (docs/08-OPEN-DECISIONS.md).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Threshold Eskalasi Write-off ke Owner (Rp)</Label>
                <Input
                  type="number"
                  className="font-mono"
                  placeholder="Belum ditentukan"
                  value={writeOffThreshold}
                  onChange={(e) => setWriteOffThreshold(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {writeOffThreshold
                    ? "Write-off di atas nilai ini akan eskalasi ke Owner."
                    : "Belum ditentukan — semua write-off tetap perlu approval Kepala Gudang/Cabang (docs/02-BUSINESS-RULES.md §5)."}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Threshold Qty Transfer Wajib Approval</Label>
                <Input
                  type="number"
                  className="font-mono"
                  placeholder="Belum ditentukan (semua transfer perlu approval)"
                  value={transferThresholdQty}
                  onChange={(e) => setTransferThresholdQty(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Ambang Stok Rendah Default (per produk)</Label>
                <Input
                  type="number"
                  className="font-mono"
                  value={lowStockDefault}
                  onChange={(e) => setLowStockDefault(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Alert Mendekati Kadaluarsa (H- berapa hari, pisahkan koma)</Label>
                <Input
                  className="font-mono"
                  placeholder="14,7"
                  value={expiryAlertDays}
                  onChange={(e) => setExpiryAlertDays(e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          <Button onClick={handleSave} disabled={saving}>
            <Save className="size-4" />
            Simpan Pengaturan
          </Button>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Landmark className="size-4" />
                Saldo Awal
              </CardTitle>
              <CardDescription>
                Sekali input, sebelum transaksi pertama tercatat — jadi titik awal pembukuan (docs/10-FINANCIAL-REPORTS.md).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {openingBalanceLoading ? (
                <Skeleton className="h-40 w-full" />
              ) : openingBalanceSet ? (
                <div className="space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Kas</span>
                    <span className="font-mono">{formatIDR(openingBalanceLines[CHART_OF_ACCOUNTS.kas] ?? 0)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Bank</span>
                    <span className="font-mono">{formatIDR(openingBalanceLines[CHART_OF_ACCOUNTS.bank] ?? 0)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Persediaan Gudang</span>
                    <span className="font-mono">
                      {formatIDR(openingBalanceLines[CHART_OF_ACCOUNTS.persediaanGudang] ?? 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Persediaan Toko</span>
                    <span className="font-mono">
                      {formatIDR(openingBalanceLines[CHART_OF_ACCOUNTS.persediaanToko] ?? 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Utang Usaha</span>
                    <span className="font-mono">
                      {formatIDR(openingBalanceLines[CHART_OF_ACCOUNTS.utangUsaha] ?? 0)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t pt-1.5 font-medium">
                    <span>Modal Owner</span>
                    <span className="font-mono">{formatIDR(openingBalanceLines[CHART_OF_ACCOUNTS.modalOwner] ?? 0)}</span>
                  </div>
                  <p className="pt-2 text-xs text-muted-foreground">
                    Sudah diinput — tidak bisa diinput ulang (mencegah dobel hitung ekuitas).
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Kas</Label>
                      <Input type="number" className="font-mono" value={obKas} onChange={(e) => setObKas(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Bank</Label>
                      <Input type="number" className="font-mono" value={obBank} onChange={(e) => setObBank(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Persediaan Gudang</Label>
                      <Input
                        type="number"
                        className="font-mono"
                        value={obPersediaanGudang}
                        onChange={(e) => setObPersediaanGudang(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Persediaan Toko</Label>
                      <Input
                        type="number"
                        className="font-mono"
                        value={obPersediaanToko}
                        onChange={(e) => setObPersediaanToko(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Utang Usaha (kalau ada)</Label>
                      <Input
                        type="number"
                        className="font-mono"
                        value={obUtangUsaha}
                        onChange={(e) => setObUtangUsaha(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Modal Owner (otomatis)</Label>
                      <Input
                        readOnly
                        className="font-mono text-muted-foreground"
                        value={formatIDR(
                          Math.max(
                            0,
                            (Number(obKas) || 0) +
                              (Number(obBank) || 0) +
                              (Number(obPersediaanGudang) || 0) +
                              (Number(obPersediaanToko) || 0) -
                              (Number(obUtangUsaha) || 0),
                          ),
                        )}
                      />
                    </div>
                  </div>
                  <Button onClick={handleSaveOpeningBalance} disabled={openingBalanceSaving}>
                    <Save className="size-4" />
                    {openingBalanceSaving ? "Menyimpan..." : "Simpan Saldo Awal"}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
