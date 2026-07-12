"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AppNotification } from "@/lib/types";

// docs/04-API-SPEC.md §3 — realtime subscription on notifications insert
// (filtered by recipient_user_id = current_user) for the in-app bell badge.
export function useNotifications(userId: string | null) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setNotifications([]);
      setLoading(false);
      return;
    }

    const supabase = createClient();
    let active = true;

    supabase
      .from("notifications")
      .select("*")
      .eq("recipient_user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(({ data }) => {
        if (active) {
          setNotifications((data as AppNotification[]) ?? []);
          setLoading(false);
        }
      });

    // Append a random string to avoid StrictMode channel reuse race conditions
    const channelId = `notifications:${userId}:${Math.random().toString(36).substring(7)}`;
    const channel = supabase
      .channel(channelId)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `recipient_user_id=eq.${userId}`,
        },
        (payload) => {
          setNotifications((prev) => [payload.new as AppNotification, ...prev]);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `recipient_user_id=eq.${userId}`,
        },
        (payload) => {
          setNotifications((prev) =>
            prev.map((n) => (n.id === payload.new.id ? (payload.new as AppNotification) : n)),
          );
        },
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [userId]);

  const markRead = async (id: string) => {
    const supabase = createClient();
    await supabase.from("notifications").update({ status: "read" }).eq("id", id);
  };

  const unreadCount = notifications.filter((n) => n.status !== "read").length;

  return { notifications, unreadCount, loading, markRead };
}
