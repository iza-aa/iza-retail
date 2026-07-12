// Reads config out of `app_settings` (docs/03-ARCHITECTURE.md §4,
// docs/08-OPEN-DECISIONS.md) — never hardcode thresholds in function logic.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export async function getAppSetting(
  supabase: SupabaseClient,
  key: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

/** Parses a comma-separated list of integers, e.g. "14,7" -> [14, 7]. */
export function parseIntList(value: string | null, fallback: number[]): number[] {
  if (!value) return fallback;
  const parsed = value
    .split(",")
    .map((v) => parseInt(v.trim(), 10))
    .filter((n) => Number.isFinite(n));
  return parsed.length > 0 ? parsed : fallback;
}

export function parseNumber(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
