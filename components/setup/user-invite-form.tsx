"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { createClient } from "@/lib/supabase/client";
import { inviteUser } from "@/app/(setup)/actions";
import { ROLE_LABEL } from "@/lib/permissions";
import type { Branch, Role, Warehouse } from "@/lib/types";

const ROLES: Role[] = ["kepala_gudang", "staf_gudang", "kepala_cabang", "kasir"];

// docs/05-UI-FLOWS.md §1 step 4 & docs/11-ACCEPTANCE-CRITERIA.md — role
// determines which of branch_id/warehouse_id is required (mutually exclusive).
export function UserInviteForm() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>("kasir");
  const [locationId, setLocationId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const needsBranch = role === "kepala_cabang" || role === "kasir";
  const needsWarehouse = role === "kepala_gudang" || role === "staf_gudang";

  useEffect(() => {
    const supabase = createClient();
    supabase
      .from("branches")
      .select("*")
      .eq("is_active", true)
      .then(({ data }) => setBranches((data as Branch[]) ?? []));
    supabase
      .from("warehouses")
      .select("*")
      .eq("is_active", true)
      .then(({ data }) => setWarehouses((data as Warehouse[]) ?? []));
  }, []);

  async function handleInvite() {
    if (!name.trim() || !email.trim()) {
      toast.error("Nama & email wajib diisi");
      return;
    }
    if ((needsBranch || needsWarehouse) && !locationId) {
      toast.error("Pilih lokasi untuk role ini");
      return;
    }

    setSubmitting(true);
    const result = await inviteUser({
      email: email.trim(),
      name: name.trim(),
      phone: phone.trim(),
      role,
      branchId: needsBranch ? locationId : null,
      warehouseId: needsWarehouse ? locationId : null,
    });
    setSubmitting(false);

    if (result.error) {
      toast.error("Gagal mengundang user", { description: result.error });
      return;
    }

    toast.success(`Undangan terkirim ke ${email}`);
    setName("");
    setEmail("");
    setPhone("");
    setLocationId("");
  }

  const locations = needsBranch ? branches : warehouses;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Undang User</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Nama</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Email</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>No. Telepon</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Role</Label>
            <Select value={role} onValueChange={(v) => { if (v) setRole(v as Role); setLocationId(""); }}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {(needsBranch || needsWarehouse) && (
          <div className="space-y-1.5">
            <Label>{needsBranch ? "Toko" : "Gudang"}</Label>
            <Select value={locationId} onValueChange={(v) => setLocationId(v || "")}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={`Pilih ${needsBranch ? "toko" : "gudang"}`} />
              </SelectTrigger>
              <SelectContent>
                {locations.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <Button type="button" onClick={handleInvite} disabled={submitting}>
          {submitting ? <Spinner className="size-4" /> : <UserPlus className="size-4" />}
          Kirim Undangan
        </Button>
      </CardContent>
    </Card>
  );
}
