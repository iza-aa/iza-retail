// POST /set-opening-balance
// docs/08-OPEN-DECISIONS.md checklist: "Saldo awal (opening balance) per akun
// diinput sebelum transaksi pertama tercatat" + docs/10-FINANCIAL-REPORTS.md
// ln 116: one journal_entry, reference_type='opening_balance', reference_id
// NULL, debit the starting asset/liability balances, credit Modal Owner
// (3000) with the balancing plug.
//
// Owner-only, one-shot: refuses if an opening_balance entry already exists
// (this must be entered once, before any other transactions — re-running it
// would double-count equity). journal_entries has no client INSERT policy
// at all (0002_rls.sql), so this must go through the service-role key like
// every other journal-writing Edge Function.

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { insertBalancedJournalEntry, CHART_OF_ACCOUNTS } from "../_shared/journal.ts";

interface SetOpeningBalanceRequest {
  created_by: string;
  kas?: number;
  bank?: number;
  persediaan_gudang?: number;
  persediaan_toko?: number;
  utang_usaha?: number;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: SetOpeningBalanceRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { created_by } = body;
  if (!created_by) {
    return errorResponse("created_by is required");
  }

  const kas = Number(body.kas ?? 0);
  const bank = Number(body.bank ?? 0);
  const persediaanGudang = Number(body.persediaan_gudang ?? 0);
  const persediaanToko = Number(body.persediaan_toko ?? 0);
  const utangUsaha = Number(body.utang_usaha ?? 0);

  for (const [label, value] of Object.entries({ kas, bank, persediaanGudang, persediaanToko, utangUsaha })) {
    if (!Number.isFinite(value) || value < 0) {
      return errorResponse(`${label} must be a non-negative number`);
    }
  }

  const totalAset = kas + bank + persediaanGudang + persediaanToko;
  const modalOwner = totalAset - utangUsaha;

  if (totalAset <= 0) {
    return errorResponse("At least one asset balance (Kas/Bank/Persediaan) must be greater than 0");
  }
  if (modalOwner <= 0) {
    return errorResponse("Utang Usaha tidak boleh melebihi total aset — Modal Owner hasil hitung harus positif");
  }

  try {
    const supabase = createAdminClient();

    const { data: user, error: userError } = await supabase
      .from("users")
      .select("role")
      .eq("id", created_by)
      .single();
    if (userError) throw userError;
    if (user?.role !== "owner") {
      return errorResponse("Only owner can set the opening balance", 403);
    }

    const { data: existing, error: existingError } = await supabase
      .from("journal_entries")
      .select("id")
      .eq("reference_type", "opening_balance")
      .limit(1)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      return errorResponse("Saldo awal sudah pernah diinput — tidak bisa diinput ulang", 409);
    }

    const lines = [
      { account_code: CHART_OF_ACCOUNTS.kas, debit: kas },
      { account_code: CHART_OF_ACCOUNTS.bank, debit: bank },
      { account_code: CHART_OF_ACCOUNTS.persediaanGudang, debit: persediaanGudang },
      { account_code: CHART_OF_ACCOUNTS.persediaanToko, debit: persediaanToko },
      { account_code: CHART_OF_ACCOUNTS.utangUsaha, credit: utangUsaha },
      { account_code: CHART_OF_ACCOUNTS.modalOwner, credit: modalOwner },
    ];

    const entry = await insertBalancedJournalEntry(supabase, {
      entry_date: new Date().toISOString().slice(0, 10),
      reference_type: "opening_balance",
      reference_id: null,
      description: "Saldo awal",
      lines,
    });

    return jsonResponse({ status: "created", entry_id: entry.id, modal_owner: modalOwner });
  } catch (err) {
    console.error("[set-opening-balance] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
