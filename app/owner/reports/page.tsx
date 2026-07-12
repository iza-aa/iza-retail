"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { createClient } from "@/lib/supabase/client";
import { formatIDR } from "@/lib/format";
import { CHART_OF_ACCOUNTS } from "@/lib/types";
import type { ChartOfAccount, JournalLine, AccountType } from "@/lib/types";

interface AccountBalance {
  account_code: string;
  account_name: string;
  account_type: AccountType;
  balance: number;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function firstOfMonthIso() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
}

function balanceOf(balances: AccountBalance[], code: string) {
  return balances.find((b) => b.account_code === code)?.balance ?? 0;
}

// docs/10-FINANCIAL-REPORTS.md §1-3 — the doc gives an exact SQL join
// pattern (chart_of_accounts LEFT JOIN journal_lines LEFT JOIN
// journal_entries, grouped, with a CASE for normal-balance direction).
// Supabase-js doesn't do arbitrary joins/GROUP BY, so per the brief's
// suggested fallback (b): fetch journal_entries in range, fetch their
// journal_lines, fetch chart_of_accounts, and reduce to per-account
// {debit,credit} sums client-side, then apply the same normal-balance CASE
// in TypeScript. This mirrors supabase/functions/export-report/index.ts's
// `computeAccountBalances` almost verbatim (that Edge Function does the
// same computation server-side for the Excel export) — kept as a client
// copy here so the on-screen report doesn't require a round trip.
async function computeAccountBalances(
  accounts: ChartOfAccount[],
  params: { dateFrom: string | null; dateTo: string },
): Promise<AccountBalance[]> {
  const supabase = createClient();

  let entryQuery = supabase.from("journal_entries").select("id").lte("entry_date", params.dateTo);
  if (params.dateFrom) entryQuery = entryQuery.gte("entry_date", params.dateFrom);
  const { data: entries, error: entriesError } = await entryQuery;
  if (entriesError) throw entriesError;

  const entryIds = (entries ?? []).map((e: { id: string }) => e.id);
  const sumByAccount = new Map<string, { debit: number; credit: number }>();

  const CHUNK = 500;
  for (let i = 0; i < entryIds.length; i += CHUNK) {
    const chunk = entryIds.slice(i, i + CHUNK);
    if (chunk.length === 0) continue;
    const { data: lines, error: linesError } = await supabase
      .from("journal_lines")
      .select("account_code, debit, credit")
      .in("journal_entry_id", chunk);
    if (linesError) throw linesError;
    for (const line of (lines as JournalLine[]) ?? []) {
      const existing = sumByAccount.get(line.account_code) ?? { debit: 0, credit: 0 };
      existing.debit += Number(line.debit);
      existing.credit += Number(line.credit);
      sumByAccount.set(line.account_code, existing);
    }
  }

  return accounts.map((acct) => {
    const sums = sumByAccount.get(acct.account_code) ?? { debit: 0, credit: 0 };
    // docs/10-FINANCIAL-REPORTS.md §1 table: asset/expense = debit - credit,
    // liability/equity/revenue = credit - debit.
    const balance =
      acct.account_type === "asset" || acct.account_type === "expense"
        ? sums.debit - sums.credit
        : sums.credit - sums.debit;
    return { ...acct, balance };
  });
}

export default function OwnerReportsPage() {
  const { user, loading: userLoading } = useCurrentUser();
  const [accounts, setAccounts] = useState<ChartOfAccount[]>([]);

  const [dateFrom, setDateFrom] = useState(firstOfMonthIso());
  const [dateTo, setDateTo] = useState(todayIso());
  const [periodBalances, setPeriodBalances] = useState<AccountBalance[] | null>(null);
  const [loadingLabaRugi, setLoadingLabaRugi] = useState(true);

  const [asOfDate, setAsOfDate] = useState(todayIso());
  const [cumulativeBalances, setCumulativeBalances] = useState<AccountBalance[] | null>(null);
  const [loadingNeraca, setLoadingNeraca] = useState(true);

  const [exporting, setExporting] = useState<"laba_rugi" | "neraca" | null>(null);

  useEffect(() => {
    if (!user || user.role !== "owner") return;
    const supabase = createClient();
    supabase
      .from("chart_of_accounts")
      .select("*")
      .then(({ data }) => setAccounts((data as ChartOfAccount[]) ?? []));
  }, [user]);

  const loadLabaRugi = useCallback(async () => {
    if (accounts.length === 0) return;
    setLoadingLabaRugi(true);
    try {
      const balances = await computeAccountBalances(accounts, { dateFrom, dateTo });
      setPeriodBalances(balances);
    } catch (err) {
      toast.error("Gagal memuat Laba-Rugi", { description: err instanceof Error ? err.message : undefined });
    }
    setLoadingLabaRugi(false);
  }, [accounts, dateFrom, dateTo]);

  const loadNeraca = useCallback(async () => {
    if (accounts.length === 0) return;
    setLoadingNeraca(true);
    try {
      const balances = await computeAccountBalances(accounts, { dateFrom: null, dateTo: asOfDate });
      setCumulativeBalances(balances);
    } catch (err) {
      toast.error("Gagal memuat Neraca", { description: err instanceof Error ? err.message : undefined });
    }
    setLoadingNeraca(false);
  }, [accounts, asOfDate]);

  useEffect(() => {
    loadLabaRugi();
  }, [loadLabaRugi]);

  useEffect(() => {
    loadNeraca();
  }, [loadNeraca]);

  async function handleExport(reportType: "laba_rugi" | "neraca") {
    setExporting(reportType);
    try {
      const supabase = createClient();
      // export-report's report_type='journal' always returns a workbook
      // with BOTH a "Laba-Rugi" sheet (for date_from..date_to) and a
      // "Neraca" sheet (as of date_to) in one call — see
      // supabase/functions/export-report/index.ts buildJournalReport. So
      // whichever tab's button is clicked, we pass that tab's own date
      // range/as-of date; the resulting file always has both sheets.
      const { data, error } = await supabase.functions.invoke("export-report", {
        body: {
          report_type: "journal",
          date_from: dateFrom,
          date_to: reportType === "laba_rugi" ? dateTo : asOfDate,
        },
      });
      if (error) throw error;
      const url = (data as { url?: string })?.url;
      if (!url) throw new Error("Edge Function tidak mengembalikan URL unduhan.");
      window.open(url, "_blank");
    } catch (err) {
      toast.error("Export belum tersedia — deploy Edge Function terlebih dahulu", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
    setExporting(null);
  }

  // ---- Laba-Rugi derived figures (docs/10 §2) ----
  const pendapatan = periodBalances ? balanceOf(periodBalances, CHART_OF_ACCOUNTS.penjualan) : 0;
  const hpp = periodBalances ? balanceOf(periodBalances, CHART_OF_ACCOUNTS.hpp) : 0;
  const labaKotor = pendapatan - hpp;
  const bebanSusut = periodBalances ? balanceOf(periodBalances, CHART_OF_ACCOUNTS.bebanSusut) : 0;
  // "+ akun expense lain jika ditambahkan" — sum every expense account
  // except HPP itself (HPP is broken out separately as cost of goods sold).
  const totalBebanOperasional = periodBalances
    ? periodBalances
        .filter((b) => b.account_type === "expense" && b.account_code !== CHART_OF_ACCOUNTS.hpp)
        .reduce((sum, b) => sum + b.balance, 0)
    : bebanSusut;
  const labaBersih = labaKotor - totalBebanOperasional;

  // ---- Neraca derived figures (docs/10 §3) ----
  const kas = cumulativeBalances ? balanceOf(cumulativeBalances, CHART_OF_ACCOUNTS.kas) : 0;
  const bank = cumulativeBalances ? balanceOf(cumulativeBalances, CHART_OF_ACCOUNTS.bank) : 0;
  const persediaanGudang = cumulativeBalances ? balanceOf(cumulativeBalances, CHART_OF_ACCOUNTS.persediaanGudang) : 0;
  const persediaanToko = cumulativeBalances ? balanceOf(cumulativeBalances, CHART_OF_ACCOUNTS.persediaanToko) : 0;
  const totalAset = cumulativeBalances
    ? cumulativeBalances.filter((b) => b.account_type === "asset").reduce((s, b) => s + b.balance, 0)
    : 0;

  const utangUsaha = cumulativeBalances ? balanceOf(cumulativeBalances, CHART_OF_ACCOUNTS.utangUsaha) : 0;
  const totalKewajiban = cumulativeBalances
    ? cumulativeBalances.filter((b) => b.account_type === "liability").reduce((s, b) => s + b.balance, 0)
    : 0;

  const modalOwner = cumulativeBalances ? balanceOf(cumulativeBalances, CHART_OF_ACCOUNTS.modalOwner) : 0;
  const cumulativeRevenue = cumulativeBalances
    ? cumulativeBalances.filter((b) => b.account_type === "revenue").reduce((s, b) => s + b.balance, 0)
    : 0;
  const cumulativeExpense = cumulativeBalances
    ? cumulativeBalances.filter((b) => b.account_type === "expense").reduce((s, b) => s + b.balance, 0)
    : 0;
  const labaBerjalan = cumulativeRevenue - cumulativeExpense;
  const totalEkuitas = modalOwner + labaBerjalan;
  const isBalanced = Math.abs(totalAset - (totalKewajiban + totalEkuitas)) < 1;

  return (
    <AppShell title="Laporan Keuangan">
      {!userLoading && user && user.role !== "owner" ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlert />
            </EmptyMedia>
            <EmptyTitle>Tidak ada akses</EmptyTitle>
            <EmptyDescription>Halaman ini khusus untuk role Owner.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Tabs defaultValue="laba_rugi" className="max-w-3xl">
          <TabsList>
            <TabsTrigger value="laba_rugi">Laba-Rugi</TabsTrigger>
            <TabsTrigger value="neraca">Neraca</TabsTrigger>
          </TabsList>

          <TabsContent value="laba_rugi" className="mt-4 space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Periode</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap items-end gap-3">
                <div className="space-y-1.5">
                  <Label>Dari</Label>
                  <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Sampai</Label>
                  <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                </div>
                <Button variant="outline" onClick={loadLabaRugi} disabled={loadingLabaRugi}>
                  Terapkan
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleExport("laba_rugi")}
                  disabled={exporting === "laba_rugi"}
                >
                  <Download className="size-4" />
                  Export Excel
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Laporan Laba-Rugi</CardTitle>
                <CardDescription>
                  Periode {dateFrom} s.d. {dateTo}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {loadingLabaRugi ? (
                  <Skeleton className="h-48 w-full" />
                ) : (
                  <Table>
                    <TableBody>
                      <TableRow>
                        <TableCell>Pendapatan (Penjualan)</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(pendapatan)}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Harga Pokok Penjualan (HPP)</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(hpp)}</TableCell>
                      </TableRow>
                      <TableRow className="font-semibold">
                        <TableCell>Laba Kotor</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(labaKotor)}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="text-muted-foreground">Beban Susut/Write-off</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(bebanSusut)}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="text-muted-foreground">Total Beban Operasional</TableCell>
                        <TableCell className="text-right font-mono">
                          {formatIDR(totalBebanOperasional)}
                        </TableCell>
                      </TableRow>
                      <TableRow className="font-semibold">
                        <TableCell>Laba Bersih</TableCell>
                        <TableCell className="text-right font-mono">{formatIDR(labaBersih)}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="neraca" className="mt-4 space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Per Tanggal</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap items-end gap-3">
                <div className="space-y-1.5">
                  <Label>Per Tanggal (kumulatif sejak awal)</Label>
                  <Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
                </div>
                <Button variant="outline" onClick={loadNeraca} disabled={loadingNeraca}>
                  Terapkan
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleExport("neraca")}
                  disabled={exporting === "neraca"}
                >
                  <Download className="size-4" />
                  Export Excel
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Neraca</CardTitle>
                <CardDescription>Per tanggal {asOfDate}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {loadingNeraca ? (
                  <Skeleton className="h-64 w-full" />
                ) : (
                  <>
                    <Table>
                      <TableBody>
                        <TableRow>
                          <TableCell className="font-semibold" colSpan={2}>
                            ASET
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Kas</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(kas)}</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Bank</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(bank)}</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Persediaan Gudang</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(persediaanGudang)}</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Persediaan Toko</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(persediaanToko)}</TableCell>
                        </TableRow>
                        <TableRow className="font-semibold">
                          <TableCell>Total Aset</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(totalAset)}</TableCell>
                        </TableRow>

                        <TableRow>
                          <TableCell className="pt-4 font-semibold" colSpan={2}>
                            KEWAJIBAN
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Utang Usaha</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(utangUsaha)}</TableCell>
                        </TableRow>
                        <TableRow className="font-semibold">
                          <TableCell>Total Kewajiban</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(totalKewajiban)}</TableCell>
                        </TableRow>

                        <TableRow>
                          <TableCell className="pt-4 font-semibold" colSpan={2}>
                            EKUITAS
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Modal Owner</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(modalOwner)}</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="pl-6 text-muted-foreground">Laba Berjalan</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(labaBerjalan)}</TableCell>
                        </TableRow>
                        <TableRow className="font-semibold">
                          <TableCell>Total Ekuitas</TableCell>
                          <TableCell className="text-right font-mono">{formatIDR(totalEkuitas)}</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>

                    {!isBalanced && (
                      <Alert variant="destructive">
                        <AlertTriangle />
                        <AlertTitle>Neraca tidak balance</AlertTitle>
                        <AlertDescription>
                          Total Aset ({formatIDR(totalAset)}) ≠ Total Kewajiban + Ekuitas (
                          {formatIDR(totalKewajiban + totalEkuitas)}). Ini seharusnya tidak terjadi
                          kalau trigger <code>check_journal_balance</code> aktif — indikasi bug atau
                          data korup (docs/10-FINANCIAL-REPORTS.md §3).
                        </AlertDescription>
                      </Alert>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}
