"use client";

import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { useNotifications } from "@/lib/hooks/use-notifications";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

// docs/05b-UI-SPEC.md §7 — full notification history, in-app source of truth.
export default function NotificationsPage() {
  const { user } = useCurrentUser();
  const { notifications, markRead } = useNotifications(user?.id ?? null);

  return (
    <AppShell title="Notifikasi">
      <div className="mx-auto max-w-2xl space-y-3">
        {notifications.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Belum ada notifikasi.
            </CardContent>
          </Card>
        ) : (
          notifications.map((n) => (
            <button
              key={n.id}
              onClick={() => markRead(n.id)}
              className={cn(
                "flex w-full items-start gap-3 border p-3 text-left transition-colors hover:bg-accent",
                n.status !== "read" && "bg-accent/30",
              )}
            >
              <Badge variant="outline" className="mt-0.5 shrink-0 font-mono text-[10px]">
                {n.type}
              </Badge>
              <div className="flex-1 space-y-1">
                <p className="whitespace-pre-line text-sm">{n.message}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {formatDateTime(n.created_at)}
                </p>
              </div>
              {n.status !== "read" && <span className="mt-1.5 size-1.5 shrink-0 bg-primary" />}
            </button>
          ))
        )}
      </div>
    </AppShell>
  );
}
