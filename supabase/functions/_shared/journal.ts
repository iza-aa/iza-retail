// Journal entry helper — the ONLY code path allowed to write
// journal_entries/journal_lines (docs/06-ROLES-PERMISSIONS.md: "harus lewat
// proses otomatis, tidak ada input manual sama sekali").
//
// Chart of accounts (docs/01-DATABASE-SCHEMA.md seed data):
//   1000 Kas                    (asset)
//   1010 Bank                   (asset)
//   1100 Persediaan Gudang      (asset)
//   1110 Persediaan Toko        (asset)
//   2000 Utang Usaha            (liability)
//   3000 Modal Owner            (equity)
//   4000 Penjualan              (revenue)
//   5000 Harga Pokok Penjualan  (expense)
//   5100 Beban Susut/Write-off  (expense)

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { JournalReferenceType } from "./types.ts";

export const CHART_OF_ACCOUNTS = {
  kas: "1000",
  bank: "1010",
  persediaanGudang: "1100",
  persediaanToko: "1110",
  utangUsaha: "2000",
  modalOwner: "3000",
  penjualan: "4000",
  hpp: "5000",
  bebanSusut: "5100",
} as const;

export interface JournalLineInput {
  account_code: string;
  debit?: number;
  credit?: number;
}

export interface InsertBalancedJournalEntryInput {
  entry_date: string; // date, 'YYYY-MM-DD'
  reference_type: JournalReferenceType;
  reference_id: string | null;
  description: string | null;
  branch_id?: string | null;
  warehouse_id?: string | null;
  lines: JournalLineInput[];
}

const EPSILON = 0.01; // tolerate sub-cent float drift on numeric(12,2)

/**
 * Inserts one `journal_entries` row plus its `journal_lines`, after
 * validating total debit === total credit (docs/13-VALIDATION-RULES.md —
 * "Total debit = total credit per entry", also enforced by a DB trigger,
 * but we fail fast here with a clearer error).
 */
export async function insertBalancedJournalEntry(
  supabase: SupabaseClient,
  input: InsertBalancedJournalEntryInput,
) {
  // DB constraint journal_lines_debit_xor_credit (supabase/migrations/0001_init.sql)
  // requires every line to be STRICTLY debit>0 XOR credit>0 — a "both zero" line
  // (e.g. an HPP pair computed from zero stock_movements, which can happen if a
  // sale item has a full shortfall and nothing was actually allocated) is
  // rejected by the DB, not just a no-op. Drop those before validating/inserting;
  // removing a (0, 0) line never affects whether the entry balances.
  const lines = input.lines
    .map((l) => ({
      account_code: l.account_code,
      debit: Number(l.debit ?? 0),
      credit: Number(l.credit ?? 0),
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  if (lines.length === 0) {
    throw new Error("insertBalancedJournalEntry: at least one non-zero line is required");
  }

  for (const line of lines) {
    if (line.debit > 0 && line.credit > 0) {
      throw new Error(
        `insertBalancedJournalEntry: line for ${line.account_code} has both debit and credit > 0`,
      );
    }
    if (line.debit < 0 || line.credit < 0) {
      throw new Error(
        `insertBalancedJournalEntry: line for ${line.account_code} has a negative amount`,
      );
    }
  }

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);

  if (Math.abs(totalDebit - totalCredit) > EPSILON) {
    throw new Error(
      `insertBalancedJournalEntry: unbalanced entry (debit=${totalDebit}, credit=${totalCredit}) for ${input.reference_type}/${input.reference_id}`,
    );
  }

  const { data: entry, error: entryError } = await supabase
    .from("journal_entries")
    .insert({
      entry_date: input.entry_date,
      reference_type: input.reference_type,
      reference_id: input.reference_id,
      description: input.description,
      branch_id: input.branch_id ?? null,
      warehouse_id: input.warehouse_id ?? null,
    })
    .select()
    .single();

  if (entryError) throw entryError;

  const { error: linesError } = await supabase.from("journal_lines").insert(
    lines.map((l) => ({
      journal_entry_id: entry.id,
      account_code: l.account_code,
      debit: l.debit,
      credit: l.credit,
    })),
  );

  if (linesError) throw linesError;

  return entry;
}

/**
 * Returns true if a journal_entry already exists for this
 * (reference_type, reference_id) pair. Used to keep Edge Functions
 * idempotent under PowerSync's automatic retry (docs/09-POWERSYNC-CONFIG.md
 * §4) — never generate two journal entries for the same event.
 */
export async function journalEntryExists(
  supabase: SupabaseClient,
  referenceType: JournalReferenceType,
  referenceId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("journal_entries")
    .select("id")
    .eq("reference_type", referenceType)
    .eq("reference_id", referenceId)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return !!data;
}
