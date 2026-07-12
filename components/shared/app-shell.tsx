"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { OfflineIndicator } from "@/components/shared/offline-indicator";
import { NotificationBell } from "@/components/shared/notification-bell";
import { UserMenu } from "@/components/shared/user-menu";
import { IosInstallBanner } from "@/components/shared/ios-install-banner";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { NAV_BY_ROLE } from "@/lib/nav-config";
import { ROLE_HOME } from "@/lib/permissions";

export function AppShell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const { user, loading } = useCurrentUser();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-3">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    );
  }

  const items = NAV_BY_ROLE[user.role];

  return (
    <SidebarProvider>
      <Sidebar collapsible="offcanvas">
        <SidebarHeader>
          <Link href={ROLE_HOME[user.role]} className="flex items-center px-2 py-1.5">
            <Image
              src="/lefttoplogo.png"
              alt="Logo"
              width={670}
              height={345}
              className="hidden h-5 w-auto dark:block"
              priority
            />
            <Image
              src="/lefttoplogolight.png"
              alt="Logo"
              width={670}
              height={345}
              className="h-5 w-auto dark:hidden"
              priority
            />
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {items.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={pathname === item.href}
                      render={
                        <Link href={item.href}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      }
                    />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter />
      </Sidebar>
      <SidebarInset>
        <IosInstallBanner />
        <header className="flex h-14 shrink-0 items-center gap-2 border-b pl-2  pr-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-14" />
          <h1 className="flex-1 text-sm font-medium">{title}</h1>
          <OfflineIndicator />
          <NotificationBell userId={user.id} />
          <UserMenu user={user} />
        </header>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
