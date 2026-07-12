// Service-role Supabase client factory for Edge Functions.
//
// This client bypasses RLS entirely — it must NEVER be exposed to the
// client/browser. It is only used inside Edge Functions (server-side Deno
// runtime) for privileged writes: journal_entries, journal_lines, and
// stock_movements of type sale/transfer/write_off, which have no
// client-writable RLS policy (see docs/06-ROLES-PERMISSIONS.md).

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

let cachedClient: SupabaseClient | null = null;

/**
 * Creates (and memoizes per isolate) a Supabase client authenticated with
 * the service role key. Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * from env — these are automatically provided by the Supabase platform for
 * every deployed Edge Function, no manual secret configuration needed for
 * these two specifically.
 */
export function createAdminClient(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables",
    );
  }

  cachedClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return cachedClient;
}
