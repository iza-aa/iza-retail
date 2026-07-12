"use client";

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { UserInviteForm } from "@/components/setup/user-invite-form";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { ROLE_LABEL } from "@/lib/permissions";
import type { AppUser, Branch, Warehouse } from "@/lib/types";

// docs/05-UI-FLOWS.md §5 "Kelola User" + docs/05b-UI-SPEC.md §6 — invite form
// (UserInviteForm handles the auth.admin invite server action) plus a table
// of existing users with an active/inactive toggle. Owner-only per
// docs/06-ROLES-PERMISSIONS.md matrix ("Kelola user & role").
export default function OwnerUsersPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [users, setUsers] = useState<AppUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    const supabase = createClient();
    const [usersRes, branchesRes, warehousesRes] = await Promise.all([
      supabase.from("users").select("*").order("created_at"),
      supabase.from("branches").select("*"),
      supabase.from("warehouses").select("*"),
    ]);
    setUsers((usersRes.data as AppUser[]) ?? []);
    setBranches((branchesRes.data as Branch[]) ?? []);
    setWarehouses((warehousesRes.data as Warehouse[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  async function toggleActive(u: AppUser) {
    const supabase = createClient();
    await supabase.from("users").update({ is_active: !u.is_active }).eq("id", u.id);
    load();
  }

  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? "—";
  const warehouseName = (id: string | null) => warehouses.find((w) => w.id === id)?.name ?? "—";

  return (
    <AppShell title="Pengguna">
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
          <UserInviteForm />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Daftar User</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-32 w-full" />
              ) : users.length === 0 ? (
                <p className="text-sm text-muted-foreground">Belum ada user.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nama</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Lokasi</TableHead>
                      <TableHead>Telepon</TableHead>
                      <TableHead>Aktif</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {users.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="font-medium">{u.name}</TableCell>
                        <TableCell>{ROLE_LABEL[u.role]}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {u.branch_id
                            ? `Toko: ${branchName(u.branch_id)}`
                            : u.warehouse_id
                              ? `Gudang: ${warehouseName(u.warehouse_id)}`
                              : "—"}
                        </TableCell>
                        <TableCell className="font-mono">{u.phone ?? "—"}</TableCell>
                        <TableCell>
                          <Switch
                            checked={u.is_active}
                            onCheckedChange={() => toggleActive(u)}
                            disabled={u.id === user?.id}
                          />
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
    </AppShell>
  );
}
