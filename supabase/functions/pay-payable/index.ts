// POST /pay-payable
// Records a payment against Utang Usaha (2000) — goods receipt credits this
// account automatically (supabase/functions/sync-batch-receipt/index.ts),
// but nothing previously recorded the other side: paying a supplier back.
// Owner-only (docs/06-ROLES-PERMISSIONS.md: Owner "memegang pembukuan").
//
// journal_entries has no client INSERT policy (0002_rls.sql) — service role
// only, same as every other journal-writing Edge Function.

import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { insertBalancedJournalEntry, CHART_OF_ACCOUNTS } from "../_shared/journal.ts";

interface PayPayableRequest {
  paid_by: string;
  amount: number;
  payment_account: "kas" | "bank";
  notes?: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: PayPayableRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { paid_by, amount, payment_account, notes } = body;

  if (!paid_by) return errorResponse("paid_by is required");
  if (!Number.isFinite(amount) || amount <= 0) return errorResponse("amount must be greater than 0");
  if (payment_account !== "kas" && payment_account !== "bank") {
    return errorResponse("payment_account must be 'kas' or 'bank'");
  }

  try {
    const supabase = createAdminClient();

    const { data: user, error: userError } = await supabase
      .from("users")
      .select("role")
      .eq("id", paid_by)
      .single();
    if (userError) throw userError;
    if (user?.role !== "owner") {
      return errorResponse("Only owner can record a payable payment", 403);
    }

    // Sanity check against the current Utang Usaha balance so a typo can't
    // push the account negative — sum journal_lines for account 2000
    // (credit - debit, liability normal balance, docs/10-FINANCIAL-REPORTS.md §1).
    const { data: entries, error: entriesError } = await supabase
      .from("journal_entries")
      .select("id");
    if (entriesError) throw entriesError;
    const entryIds = (entries ?? []).map((e: { id: string }) => e.id);

    let currentPayable = 0;
    if (entryIds.length > 0) {
      const { data: lines, error: linesError } = await supabase
        .from("journal_lines")
        .select("debit, credit")
        .eq("account_code", CHART_OF_ACCOUNTS.utangUsaha)
        .in("journal_entry_id", entryIds);
      if (linesError) throw linesError;
      for (const l of lines ?? []) {
        currentPayable += Number(l.credit) - Number(l.debit);
      }
    }

    if (amount > currentPayable + 0.01) {
      return errorResponse(
        `Jumlah pembayaran (${amount}) melebihi sisa Utang Usaha saat ini (${currentPayable})`,
        409,
      );
    }

    const { data: payment, error: paymentError } = await supabase
      .from("payable_payments")
      .insert({
        amount,
        payment_account,
        notes: notes ?? null,
        paid_by,
      })
      .select()
      .single();
    if (paymentError) throw paymentError;

    const cashOrBankAccount = payment_account === "kas" ? CHART_OF_ACCOUNTS.kas : CHART_OF_ACCOUNTS.bank;

    const entry = await insertBalancedJournalEntry(supabase, {
      entry_date: new Date().toISOString().slice(0, 10),
      reference_type: "payable_payment",
      reference_id: payment.id,
      description: `Pembayaran Utang Usaha${notes ? ` — ${notes}` : ""}`,
      lines: [
        { account_code: CHART_OF_ACCOUNTS.utangUsaha, debit: amount },
        { account_code: cashOrBankAccount, credit: amount },
      ],
    });

    return jsonResponse({ status: "created", payment_id: payment.id, entry_id: entry.id, remaining_payable: currentPayable - amount });
  } catch (err) {
    console.error("[pay-payable] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
