"use client";

import { ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { LocationManager } from "@/components/setup/location-manager";
import { useCurrentUser } from "@/lib/hooks/use-current-user";

// docs/05-UI-FLOWS.md §5 "Kelola Toko & Gudang" — same module as the setup
// wizard's Toko/Gudang steps, reused here without stepper chrome. Owner can
// add locations any time, not just once at first setup.
export default function OwnerLocationsPage() {
  const { user, loading } = useCurrentUser();

  return (
    <AppShell title="Toko & Gudang">
      {!loading && user && user.role !== "owner" ? (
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
        <Tabs defaultValue="branches" className="max-w-3xl">
          <TabsList>
            <TabsTrigger value="branches">Toko</TabsTrigger>
            <TabsTrigger value="warehouses">Gudang</TabsTrigger>
          </TabsList>
          <TabsContent value="branches" className="mt-4">
            <LocationManager table="branches" entityLabel="Toko" />
          </TabsContent>
          <TabsContent value="warehouses" className="mt-4">
            <LocationManager table="warehouses" entityLabel="Gudang" />
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}
