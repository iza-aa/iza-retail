// docs/07-NOTIFICATIONS.md §4: "maksimal 1x per hari per item" — check for
// an existing notification of the same type + related_entity + recipient
// sent within the last 24h before sending another one. Scoping by
// recipient_user_id as well as the entity id is what keeps this correct for
// low-stock (same product, different location -> different recipient ->
// not throttled against each other) without needing a composite entity key.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { NotificationType } from "./types.ts";

export async function wasNotifiedRecently(
  supabase: SupabaseClient,
  params: {
    type: NotificationType;
    related_entity_id: string;
    recipient_user_id: string;
    withinHours?: number;
  },
): Promise<boolean> {
  const withinHours = params.withinHours ?? 24;
  const since = new Date(Date.now() - withinHours * 60 * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from("notifications")
    .select("id")
    .eq("type", params.type)
    .eq("related_entity_id", params.related_entity_id)
    .eq("recipient_user_id", params.recipient_user_id)
    .gte("created_at", since)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return !!data;
}
