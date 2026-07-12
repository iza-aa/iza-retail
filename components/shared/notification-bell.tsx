"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useNotifications } from "@/lib/hooks/use-notifications";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export function NotificationBell({ userId }: { userId: string | null }) {
  const { notifications, unreadCount, markRead } = useNotifications(userId);

  return (
    <Popover>
      <PopoverTrigger render={
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="size-5" />
          {unreadCount > 0 && (
            <Badge
              variant="destructive"
              className="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-[10px] font-mono"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </Badge>
          )}
        </Button>
      } />
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">Notifikasi</span>
          <Link href="/notifications" className="text-xs text-muted-foreground hover:underline">
            Lihat semua
          </Link>
        </div>
        <ScrollArea className="h-80">
          {notifications.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">Belum ada notifikasi.</p>
          ) : (
            <ul>
              {notifications.map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => markRead(n.id)}
                    className={cn(
                      "w-full border-b px-3 py-2 text-left text-sm hover:bg-accent",
                      n.status !== "read" && "bg-accent/40",
                    )}
                  >
                    <div className="flex items-center gap-2">
                      {n.status !== "read" && (
                        <span className="size-1.5 shrink-0 bg-primary" />
                      )}
                      <span className="flex-1 whitespace-pre-line">{n.message}</span>
                    </div>
                    <span className="mt-1 block font-mono text-[11px] text-muted-foreground">
                      {formatDateTime(n.created_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
