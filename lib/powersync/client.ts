// Singleton PowerSync database instance (browser/IndexedDB-backed via
// @powersync/web) + connect() helper, used across the app for local
// (offline-first) reads/writes that sync to Supabase per
// powersync-sync-rules.yaml and lib/powersync/connector.ts.

import { PowerSyncDatabase } from "@powersync/web";
import { AppSchema } from "@/lib/powersync/schema";
import { SupabaseConnector } from "@/lib/powersync/connector";

// A single connector instance is reused for the lifetime of the app —
// fetchCredentials() always pulls a fresh Supabase session under the hood,
// so there's no need to recreate it on login/logout.
export const connector = new SupabaseConnector();

// `new PowerSyncDatabase(...)` opens (creates, if missing) a local SQLite
// database in the browser (IndexedDB via wa-sqlite/OPFS depending on browser
// support) named `azza.db`. This must only be instantiated once per tab —
// module-level singleton keeps it that way across Fast Refresh / re-imports.
export const db = new PowerSyncDatabase({
  schema: AppSchema,
  database: {
    dbFilename: "azza.db",
  },
});

let connecting: Promise<void> | null = null;

/**
 * Start the PowerSync sync stream. Call this once Supabase auth has
 * succeeded (e.g. right after sign-in, and again on app load if a session
 * already exists) — fetchCredentials() on the connector will pull the
 * current Supabase session lazily, so this can safely be called speculatively.
 */
export function connect(): Promise<void> {
  if (!connecting) {
    connecting = db.connect(connector).catch((error) => {
      // Allow retrying connect() after a failure instead of being stuck
      // rejecting forever on the cached promise.
      connecting = null;
      throw error;
    });
  }
  return connecting;
}

/**
 * Disconnect the sync stream and clear local data — call on sign-out so the
 * next user on this device doesn't see the previous user's synced rows.
 */
export async function disconnectAndClear(): Promise<void> {
  connecting = null;
  await db.disconnectAndClear();
}
