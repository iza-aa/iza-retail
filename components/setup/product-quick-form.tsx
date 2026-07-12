"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";

// docs/05-UI-FLOWS.md §1 step 5 — optional at setup time, product master
// data can also be added later from Owner > Produk. See docs/08-OPEN-
// DECISIONS.md #5: never pre-seed with an assumed product list.
export function ProductQuickForm({ onAdded }: { onAdded?: () => void }) {
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [barcode, setBarcode] = useState("");
  const [price, setPrice] = useState("");
  const [weight, setWeight] = useState("");
  const [bpomNumber, setBpomNumber] = useState("");
  const [bpomExpiry, setBpomExpiry] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit() {
    if (!sku.trim() || !name.trim() || !category.trim() || !barcode.trim()) {
      toast.error("Lengkapi field wajib");
      return;
    }
    if (!price || Number(price) <= 0) {
      toast.error("Harga harus lebih dari 0");
      return;
    }
    if (!weight || Number(weight) <= 0) {
      toast.error("Berat harus lebih dari 0");
      return;
    }

    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase.from("products").insert({
      sku: sku.trim(),
      name: name.trim(),
      category: category.trim(),
      barcode_manufacturer: barcode.trim(),
      unit: "pack",
      weight_grams: Number(weight),
      price: Number(price),
      bpom_number: bpomNumber.trim(),
      bpom_expiry_date: bpomExpiry || null,
      is_active: true,
    });
    setSaving(false);

    if (error) {
      toast.error("Gagal menambah produk", { description: error.message });
      return;
    }

    toast.success(`Produk "${name}" ditambahkan`);
    setSku("");
    setName("");
    setCategory("");
    setBarcode("");
    setPrice("");
    setWeight("");
    setBpomNumber("");
    setBpomExpiry("");
    onAdded?.();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Tambah Produk</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>SKU</Label>
          <Input value={sku} onChange={(e) => setSku(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Nama Produk</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Kategori</Label>
          <Input value={category} onChange={(e) => setCategory(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Barcode Manufaktur</Label>
          <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Harga Jual</Label>
          <Input
            type="number"
            className="font-mono"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Berat per Pack (gram)</Label>
          <Input
            type="number"
            className="font-mono"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>No. Izin Edar BPOM</Label>
          <Input value={bpomNumber} onChange={(e) => setBpomNumber(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Tanggal Kadaluarsa Izin BPOM</Label>
          <Input type="date" value={bpomExpiry} onChange={(e) => setBpomExpiry(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <Button type="button" variant="outline" onClick={handleSubmit} disabled={saving}>
            <Plus className="size-4" />
            Tambah Produk Lain
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
