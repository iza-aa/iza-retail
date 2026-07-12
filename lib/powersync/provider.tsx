"use client";

// Wraps @powersync/react's PowerSyncContext so pages/components can use its
// hooks (useQuery, useStatus, usePowerSync, ...) for reactive local queries
// against the PowerSync SQLite database. Installed @powersync/react is
// 1.10.0 — its top-level export is `PowerSyncContext` (a React context whose
// Provider we render below), not a dedicated "PowerSyncContextProvider"
// component; there's also no separate connect-on-mount helper in the
// package, so that's handled explicitly here via lib/powersync/client.ts.

import { useEffect, type ReactNode } from "react";
import { PowerSyncContext } from "@powersync/react";
import { db, connect } from "@/lib/powersync/client";

export function PowerSyncContextProvider({
  children,
}: {
  children: ReactNode;
}) {
  useEffect(() => {
    // Kick off the sync stream once this provider mounts (app shell). Safe
    // to call even if the user isn't signed in yet — fetchCredentials()
    // returns null in that case and PowerSync just stays disconnected until
    // connect() is invoked again after sign-in (see lib/powersync/client.ts).
    connect().catch((error) => {
      console.error("[PowerSync] initial connect() failed", error);
    });
  }, []);

  return (
    <PowerSyncContext.Provider value={db}>{children}</PowerSyncContext.Provider>
  );
}
