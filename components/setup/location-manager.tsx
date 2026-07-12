"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { createClient } from "@/lib/supabase/client";
import type { Branch, Warehouse } from "@/lib/types";

type Location = Branch | Warehouse;

// docs/05-UI-FLOWS.md §1 & docs/11-ACCEPTANCE-CRITERIA.md — reused both by
// the setup wizard (first-run) and "Kelola Toko & Gudang" (owner menu,
// available any time — owner can add locations without a developer).
export function LocationManager({
  table,
  entityLabel,
}: {
  table: "branches" | "warehouses";
  entityLabel: string;
}) {
  const [items, setItems] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const supabase = createClient();
    const { data } = await supabase.from(table).select("*").order("created_at");
    setItems((data as Location[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, [table]);

  async function addLocation() {
    if (!name.trim()) {
      toast.error(`Nama ${entityLabel.toLowerCase()} wajib diisi`);
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase.from(table).insert({
      name: name.trim(),
      address: address.trim() || null,
      phone: phone.trim() || null,
    });
    setSaving(false);

    if (error) {
      toast.error(`Gagal menambah ${entityLabel.toLowerCase()}`, { description: error.message });
      return;
    }

    toast.success(`${entityLabel} ditambahkan`);
    setName("");
    setAddress("");
    setPhone("");
    load();
  }

  async function toggleActive(item: Location) {
    const supabase = createClient();
    await supabase.from(table).update({ is_active: !item.is_active }).eq("id", item.id);
    load();
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tambah {entityLabel}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label>Nama {entityLabel}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Alamat (opsional)</Label>
            <Textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
          </div>
          <div className="space-y-1.5">
            <Label>Telepon (opsional)</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <Button type="button" variant="outline" onClick={addLocation} disabled={saving}>
            <Plus className="size-4" />
            Tambah {entityLabel} Lain
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : items.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nama</TableHead>
              <TableHead>Alamat</TableHead>
              <TableHead>Telepon</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">{item.name}</TableCell>
                <TableCell className="text-muted-foreground">{item.address ?? "—"}</TableCell>
                <TableCell className="font-mono">{item.phone ?? "—"}</TableCell>
                <TableCell>{item.is_active ? "Aktif" : "Nonaktif"}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="icon" onClick={() => toggleActive(item)}>
                    <Trash2 className="size-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="text-sm text-muted-foreground">Belum ada {entityLabel.toLowerCase()}.</p>
      )}
    </div>
  );
}
