import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * Service-role client — server-only (Server Actions / Route Handlers).
 * Never import this from a Client Component; SUPABASE_SERVICE_ROLE_KEY must
 * never reach the browser bundle (docs/README.md "Keamanan").
 */
export function createAdminClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}
