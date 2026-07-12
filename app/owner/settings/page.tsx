"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Save, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { APP_SETTING_KEYS } from "@/lib/types";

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
        </div>
      )}
    </AppShell>
  );
}
