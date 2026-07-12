// Cron: daily-summary
// docs/04-API-SPEC.md §2 — "(opsional, fase lanjut)" — Malam, kirim
// ringkasan omzet & stok ke Owner via WA. See ./README.md for schedule.
//
// Explicitly out of scope for the initial build per the docs ("opsional,
// fase lanjut") — this is a minimal placeholder so the cron slot exists and
// wiring can be completed later without inventing report content that
// hasn't been specced (e.g. exact omzet/stok summary format isn't defined
// anywhere in docs/07-NOTIFICATIONS.md beyond "ringkasan omzet & stok").

import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";

Deno.serve((req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  // TODO(open-decision): implement once the exact daily summary content
  // (omzet per toko, stok summary, format) is specced — see
  // docs/04-API-SPEC.md §2 and docs/07-NOTIFICATIONS.md §6.
  return jsonResponse({
    status: "not_implemented",
    note: "daily-summary is optional/fase lanjut per docs/04-API-SPEC.md §2 — placeholder only.",
  });
});
