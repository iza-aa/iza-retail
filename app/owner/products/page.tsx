"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Search, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { ProductQuickForm } from "@/components/setup/product-quick-form";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR, formatDate } from "@/lib/format";
import type { Product } from "@/lib/types";

// docs/05-UI-FLOWS.md §5 "Kelola Produk" + docs/05b-UI-SPEC.md §6 — quick-add
// form plus a searchable table with an edit dialog (fields per
// docs/13-VALIDATION-RULES.md "Produk"). TanStack Table isn't installed, so
// per the brief a plain Table + client-side Input filter is enough for this
// product-catalog scale (dozens, not tens of thousands of SKUs).
export default function OwnerProductsPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    const supabase = createClient();
    const { data } = await supabase.from("products").select("*").order("name");
    setProducts((data as Product[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode_manufacturer.toLowerCase().includes(q),
    );
  }, [products, search]);

  async function saveEdit() {
    if (!editing) return;
    if (!editing.sku.trim() || !editing.name.trim() || !editing.category.trim()) {
      toast.error("Lengkapi field wajib");
      return;
    }
    if (editing.price <= 0) {
      toast.error("Harga harus lebih dari 0");
      return;
    }

    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase
      .from("products")
      .update({
        sku: editing.sku.trim(),
        name: editing.name.trim(),
        category: editing.category.trim(),
        barcode_manufacturer: editing.barcode_manufacturer.trim(),
        unit: editing.unit,
        weight_grams: editing.weight_grams,
        price: editing.price,
        bpom_number: editing.bpom_number,
        bpom_expiry_date: editing.bpom_expiry_date,
        is_active: editing.is_active,
        updated_by: user?.id ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", editing.id);
    setSaving(false);

    if (error) {
      toast.error("Gagal menyimpan produk", { description: error.message });
      return;
    }

    toast.success("Produk diperbarui");
    setEditing(null);
    load();
  }

  return (
    <AppShell title="Produk">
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
        <div className="space-y-4">
          <ProductQuickForm onAdded={load} />

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="text-base">Daftar Produk</CardTitle>
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-7"
                  placeholder="Cari nama/SKU/barcode..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-40 w-full" />
              ) : filtered.length === 0 ? (
                <p className="text-sm text-muted-foreground">Tidak ada produk yang cocok.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Nama</TableHead>
                      <TableHead>Kategori</TableHead>
                      <TableHead className="text-right">Harga</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="w-20" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="font-mono">{p.sku}</TableCell>
                        <TableCell className="font-medium">{p.name}</TableCell>
                        <TableCell className="text-muted-foreground">{p.category}</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(p.price)}</TableCell>
                        <TableCell>
                          <Badge variant={p.is_active ? "default" : "outline"}>
                            {p.is_active ? "Aktif" : "Nonaktif"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>
                            Edit
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          {editing && (
            <>
              <DialogHeader>
                <DialogTitle>Edit Produk</DialogTitle>
              </DialogHeader>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>SKU</Label>
                  <Input
                    value={editing.sku}
                    onChange={(e) => setEditing({ ...editing, sku: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Nama Produk</Label>
                  <Input
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Kategori</Label>
                  <Input
                    value={editing.category}
                    onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Barcode Manufaktur</Label>
                  <Input
                    value={editing.barcode_manufacturer}
                    onChange={(e) =>
                      setEditing({ ...editing, barcode_manufacturer: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Harga Jual</Label>
                  <Input
                    type="number"
                    className="font-mono"
                    value={editing.price}
                    onChange={(e) => setEditing({ ...editing, price: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Berat per Pack (gram)</Label>
                  <Input
                    type="number"
                    className="font-mono"
                    value={editing.weight_grams}
                    onChange={(e) =>
                      setEditing({ ...editing, weight_grams: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>No. Izin Edar BPOM</Label>
                  <Input
                    value={editing.bpom_number}
                    onChange={(e) => setEditing({ ...editing, bpom_number: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Tanggal Kadaluarsa Izin BPOM</Label>
                  <Input
                    type="date"
                    value={editing.bpom_expiry_date?.slice(0, 10) ?? ""}
                    onChange={(e) =>
                      setEditing({ ...editing, bpom_expiry_date: e.target.value })
                    }
                  />
                </div>
                <div className="flex items-center justify-between sm:col-span-2">
                  <Label>Status</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditing({ ...editing, is_active: !editing.is_active })}
                  >
                    {editing.is_active ? "Aktif — klik nonaktifkan" : "Nonaktif — klik aktifkan"}
                  </Button>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>
                  Batal
                </Button>
                <Button onClick={saveEdit} disabled={saving}>
                  Simpan
                </Button>
              </DialogFooter>
              <p className="text-xs text-muted-foreground">
                Terakhir diubah: {editing.updated_at ? formatDate(editing.updated_at) : "—"}
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
