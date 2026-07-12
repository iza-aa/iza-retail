// POST /export-report
// docs/04-API-SPEC.md + docs/10-FINANCIAL-REPORTS.md
//
// Input:  { report_type: 'journal'|'stock'|'sales', date_from, date_to, branch_id?, warehouse_id? }
// Proses: query data per filter, generate .xlsx server-side (exceljs),
//         upload to Supabase Storage bucket 'reports', return a 1h signed URL.
//
// Number formatting: Indonesian convention is "." thousands / "," decimal
// (docs/10-FINANCIAL-REPORTS.md §5). Excel's built-in numFmt separators
// render using the *opening application's* locale, not embedded literal
// characters, so to guarantee the exact separators regardless of the
// viewer's Excel locale we format numeric cells as locale-formatted text
// (id-ID), right-aligned — this is a deliberate judgment call, see summary.

import ExcelJS from "npm:exceljs@^4";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { errorResponse, handlePreflight, jsonResponse } from "../_shared/cors.ts";
import { getAppSetting } from "../_shared/app-settings.ts";
import { APP_SETTING_KEYS, type AccountType, type LocationType } from "../_shared/types.ts";

type ReportType = "journal" | "stock" | "sales";

interface ExportReportRequest {
  report_type: ReportType;
  date_from: string;
  date_to: string;
  branch_id?: string | null;
  warehouse_id?: string | null;
}

function idr(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString("id-ID", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.alignment = { vertical: "middle" };
}

function addNumberCell(row: ExcelJS.Row, colIndex: number, value: number) {
  const cell = row.getCell(colIndex);
  cell.value = idr(value);
  cell.alignment = { horizontal: "right" };
}

// ---------------------------------------------------------------------------
// Journal report (Neraca + Laba-Rugi) — docs/10-FINANCIAL-REPORTS.md §1-3
// ---------------------------------------------------------------------------

interface AccountBalance {
  account_code: string;
  account_name: string;
  account_type: AccountType;
  balance: number;
}

async function computeAccountBalances(
  supabase: SupabaseClient,
  params: {
    dateFrom: string | null; // null = no lower bound (cumulative)
    dateTo: string;
    branchId?: string | null;
    warehouseId?: string | null;
  },
): Promise<AccountBalance[]> {
  const { data: accounts, error: accountsError } = await supabase
    .from("chart_of_accounts")
    .select("account_code, account_name, account_type");
  if (accountsError) throw accountsError;

  let entryQuery = supabase.from("journal_entries").select("id").lte("entry_date", params.dateTo);
  if (params.dateFrom) entryQuery = entryQuery.gte("entry_date", params.dateFrom);
  if (params.branchId) entryQuery = entryQuery.eq("branch_id", params.branchId);
  if (params.warehouseId) entryQuery = entryQuery.eq("warehouse_id", params.warehouseId);

  const { data: entries, error: entriesError } = await entryQuery;
  if (entriesError) throw entriesError;

  const entryIds = (entries ?? []).map((e: { id: string }) => e.id);
  const sumByAccount = new Map<string, { debit: number; credit: number }>();

  const CHUNK = 500;
  for (let i = 0; i < entryIds.length; i += CHUNK) {
    const chunk = entryIds.slice(i, i + CHUNK);
    const { data: lines, error: linesError } = await supabase
      .from("journal_lines")
      .select("account_code, debit, credit")
      .in("journal_entry_id", chunk);
    if (linesError) throw linesError;
    for (const line of (lines ?? []) as { account_code: string; debit: number; credit: number }[]) {
      const existing = sumByAccount.get(line.account_code) ?? { debit: 0, credit: 0 };
      existing.debit += Number(line.debit);
      existing.credit += Number(line.credit);
      sumByAccount.set(line.account_code, existing);
    }
  }

  return (accounts ?? []).map((acct: { account_code: string; account_name: string; account_type: AccountType }) => {
    const sums = sumByAccount.get(acct.account_code) ?? { debit: 0, credit: 0 };
    const balance = acct.account_type === "asset" || acct.account_type === "expense"
      ? sums.debit - sums.credit
      : sums.credit - sums.debit;
    return {
      account_code: acct.account_code,
      account_name: acct.account_name,
      account_type: acct.account_type,
      balance,
    };
  });
}

function balanceOf(balances: AccountBalance[], code: string): number {
  return balances.find((b) => b.account_code === code)?.balance ?? 0;
}

async function buildJournalReport(
  workbook: ExcelJS.Workbook,
  supabase: SupabaseClient,
  req: ExportReportRequest,
  businessName: string,
) {
  const periodBalances = await computeAccountBalances(supabase, {
    dateFrom: req.date_from,
    dateTo: req.date_to,
    branchId: req.branch_id,
    warehouseId: req.warehouse_id,
  });
  const cumulativeBalances = await computeAccountBalances(supabase, {
    dateFrom: null,
    dateTo: req.date_to,
    branchId: req.branch_id,
    warehouseId: req.warehouse_id,
  });

  // ---- Laba-Rugi (period) ----
  const lr = workbook.addWorksheet("Laba-Rugi");
  lr.addRow([businessName]);
  lr.addRow([`Laba-Rugi periode ${req.date_from} s.d. ${req.date_to}`]);
  lr.addRow([`Digenerate: ${new Date().toISOString()}`]);
  lr.addRow([]);
  styleHeaderRow(lr.addRow(["Akun", "Nilai"]));

  const pendapatan = balanceOf(periodBalances, "4000");
  const hpp = balanceOf(periodBalances, "5000");
  const labaKotor = pendapatan - hpp;
  const bebanSusut = balanceOf(periodBalances, "5100");
  const totalBebanOperasional = bebanSusut;
  const labaBersih = labaKotor - totalBebanOperasional;

  const addLrRow = (label: string, value: number, bold = false) => {
    const row = lr.addRow([label]);
    addNumberCell(row, 2, value);
    if (bold) row.font = { bold: true };
  };

  addLrRow("Pendapatan (Penjualan)", pendapatan);
  addLrRow("Harga Pokok Penjualan (HPP)", hpp);
  addLrRow("Laba Kotor", labaKotor, true);
  lr.addRow([]);
  lr.addRow(["Beban Operasional"]).font = { bold: true };
  addLrRow("Beban Susut/Write-off", bebanSusut);
  addLrRow("Total Beban Operasional", totalBebanOperasional, true);
  lr.addRow([]);
  addLrRow("Laba Bersih", labaBersih, true);
  lr.columns = [{ width: 32 }, { width: 20 }];

  // ---- Neraca (as of date_to, cumulative) ----
  const neraca = workbook.addWorksheet("Neraca");
  neraca.addRow([businessName]);
  neraca.addRow([`Neraca per tanggal ${req.date_to}`]);
  neraca.addRow([`Digenerate: ${new Date().toISOString()}`]);
  neraca.addRow([]);
  styleHeaderRow(neraca.addRow(["Akun", "Nilai"]));

  const addNRow = (label: string, value: number, bold = false) => {
    const row = neraca.addRow([label]);
    addNumberCell(row, 2, value);
    if (bold) row.font = { bold: true };
  };

  const kas = balanceOf(cumulativeBalances, "1000");
  const bank = balanceOf(cumulativeBalances, "1010");
  const persediaanGudang = balanceOf(cumulativeBalances, "1100");
  const persediaanToko = balanceOf(cumulativeBalances, "1110");
  const totalAsetLancar = kas + bank + persediaanGudang + persediaanToko;
  const totalAset = cumulativeBalances
    .filter((b) => b.account_type === "asset")
    .reduce((s, b) => s + b.balance, 0);

  const utangUsaha = balanceOf(cumulativeBalances, "2000");
  const totalKewajiban = cumulativeBalances
    .filter((b) => b.account_type === "liability")
    .reduce((s, b) => s + b.balance, 0);

  const modalOwner = balanceOf(cumulativeBalances, "3000");
  const cumulativeRevenue = cumulativeBalances
    .filter((b) => b.account_type === "revenue")
    .reduce((s, b) => s + b.balance, 0);
  const cumulativeExpense = cumulativeBalances
    .filter((b) => b.account_type === "expense")
    .reduce((s, b) => s + b.balance, 0);
  const labaBerjalan = cumulativeRevenue - cumulativeExpense;
  const totalEkuitas = modalOwner + labaBerjalan;

  neraca.addRow(["ASET"]).font = { bold: true };
  addNRow("  Kas", kas);
  addNRow("  Bank", bank);
  addNRow("  Persediaan Gudang", persediaanGudang);
  addNRow("  Persediaan Toko", persediaanToko);
  addNRow("Total Aset Lancar", totalAsetLancar, true);
  addNRow("Total Aset", totalAset, true);
  neraca.addRow([]);
  neraca.addRow(["KEWAJIBAN"]).font = { bold: true };
  addNRow("  Utang Usaha", utangUsaha);
  addNRow("Total Kewajiban", totalKewajiban, true);
  neraca.addRow([]);
  neraca.addRow(["EKUITAS"]).font = { bold: true };
  addNRow("  Modal Owner", modalOwner);
  addNRow("  Laba Berjalan", labaBerjalan);
  addNRow("Total Ekuitas", totalEkuitas, true);
  neraca.addRow([]);
  addNRow("CEK: Total Aset", totalAset);
  addNRow("CEK: Total Kewajiban + Ekuitas", totalKewajiban + totalEkuitas);
  if (Math.abs(totalAset - (totalKewajiban + totalEkuitas)) > 0.01) {
    const warn = neraca.addRow(["PERINGATAN: Neraca tidak balance — periksa data jurnal."]);
    warn.font = { bold: true, color: { argb: "FFCC0000" } };
  }
  neraca.columns = [{ width: 32 }, { width: 20 }];
}

// ---------------------------------------------------------------------------
// Stock report — docs/10-FINANCIAL-REPORTS.md §4 ("Nilai stok per lokasi")
// ---------------------------------------------------------------------------

async function buildStockReport(
  workbook: ExcelJS.Workbook,
  supabase: SupabaseClient,
  req: ExportReportRequest,
  businessName: string,
) {
  let stockQuery = supabase
    .from("stock")
    .select("product_id, batch_id, location_type, location_id, quantity")
    .gt("quantity", 0);

  if (req.warehouse_id) {
    stockQuery = stockQuery.eq("location_type", "warehouse").eq("location_id", req.warehouse_id);
  } else if (req.branch_id) {
    stockQuery = stockQuery.eq("location_type", "branch").eq("location_id", req.branch_id);
  }

  const { data: stockRows, error: stockError } = await stockQuery;
  if (stockError) throw stockError;

  const productIds = [...new Set((stockRows ?? []).map((r: { product_id: string }) => r.product_id))];
  const batchIds = [...new Set((stockRows ?? []).map((r: { batch_id: string }) => r.batch_id))];

  const [{ data: products, error: productsError }, { data: batches, error: batchesError }] = await Promise.all([
    productIds.length
      ? supabase.from("products").select("id, sku, name, category").in("id", productIds)
      : Promise.resolve({ data: [], error: null }),
    batchIds.length
      ? supabase.from("batches").select("id, batch_code, expiry_date, purchase_price").in("id", batchIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (productsError) throw productsError;
  if (batchesError) throw batchesError;

  const productById = new Map<string, { id: string; sku: string; name: string; category: string }>(
    (products ?? []).map((p: any) => [p.id, p]),
  );
  const batchById = new Map<
    string,
    { id: string; batch_code: string; expiry_date: string; purchase_price: number }
  >((batches ?? []).map((b: any) => [b.id, b]));

  const locationTypes: LocationType[] = ["warehouse", "branch"];
  const locationNameByKey = new Map<string, string>();
  for (const type of locationTypes) {
    const ids = [
      ...new Set(
        (stockRows ?? [])
          .filter((r: { location_type: LocationType }) => r.location_type === type)
          .map((r: { location_id: string }) => r.location_id),
      ),
    ];
    if (ids.length === 0) continue;
    const table = type === "warehouse" ? "warehouses" : "branches";
    const { data: locs, error: locError } = await supabase.from(table).select("id, name").in("id", ids);
    if (locError) throw locError;
    for (const loc of (locs ?? []) as { id: string; name: string }[]) {
      locationNameByKey.set(`${type}|${loc.id}`, loc.name);
    }
  }

  const sheet = workbook.addWorksheet("Stok");
  sheet.addRow([businessName]);
  sheet.addRow([`Laporan stok per ${new Date().toISOString().slice(0, 10)}`]);
  sheet.addRow([]);
  styleHeaderRow(
    sheet.addRow([
      "SKU",
      "Produk",
      "Kategori",
      "Batch",
      "Expired",
      "Lokasi",
      "Qty",
      "Harga Beli/pack",
      "Nilai Stok",
    ]),
  );

  let totalValue = 0;
  for (const row of stockRows ?? []) {
    const product = productById.get(row.product_id);
    const batch = batchById.get(row.batch_id);
    const locationName = locationNameByKey.get(`${row.location_type}|${row.location_id}`) ?? row.location_id;
    const purchasePrice = Number(batch?.purchase_price ?? 0);
    const value = row.quantity * purchasePrice;
    totalValue += value;

    const excelRow = sheet.addRow([
      product?.sku ?? "",
      product?.name ?? "",
      product?.category ?? "",
      batch?.batch_code ?? "",
      batch?.expiry_date ?? "",
      `${row.location_type === "warehouse" ? "Gudang" : "Toko"}: ${locationName}`,
      row.quantity,
    ]);
    addNumberCell(excelRow, 8, purchasePrice);
    addNumberCell(excelRow, 9, value);
  }

  sheet.addRow([]);
  const totalRow = sheet.addRow(["", "", "", "", "", "", "", "Total Nilai Stok"]);
  addNumberCell(totalRow, 9, totalValue);
  totalRow.font = { bold: true };

  sheet.columns = [
    { width: 14 },
    { width: 28 },
    { width: 16 },
    { width: 18 },
    { width: 12 },
    { width: 24 },
    { width: 10 },
    { width: 16 },
    { width: 18 },
  ];
}

// ---------------------------------------------------------------------------
// Sales report — detail + omzet per toko
// ---------------------------------------------------------------------------

async function buildSalesReport(
  workbook: ExcelJS.Workbook,
  supabase: SupabaseClient,
  req: ExportReportRequest,
  businessName: string,
) {
  let salesQuery = supabase
    .from("sales")
    .select("id, branch_id, cashier_id, payment_method, total_amount, created_at")
    .gte("created_at", req.date_from)
    .lte("created_at", `${req.date_to}T23:59:59`);
  if (req.branch_id) salesQuery = salesQuery.eq("branch_id", req.branch_id);

  const { data: sales, error: salesError } = await salesQuery;
  if (salesError) throw salesError;

  const saleIds = (sales ?? []).map((s: { id: string }) => s.id);
  const { data: items, error: itemsError } = saleIds.length
    ? await supabase.from("sale_items").select("sale_id, product_id, quantity, unit_price, subtotal").in("sale_id", saleIds)
    : { data: [], error: null };
  if (itemsError) throw itemsError;

  const branchIds = [...new Set((sales ?? []).map((s: { branch_id: string }) => s.branch_id))];
  const cashierIds = [...new Set((sales ?? []).map((s: { cashier_id: string }) => s.cashier_id))];
  const productIds = [...new Set((items ?? []).map((i: { product_id: string }) => i.product_id))];

  const [{ data: branches }, { data: cashiers }, { data: products }] = await Promise.all([
    branchIds.length ? supabase.from("branches").select("id, name").in("id", branchIds) : Promise.resolve({ data: [] }),
    cashierIds.length ? supabase.from("users").select("id, name").in("id", cashierIds) : Promise.resolve({ data: [] }),
    productIds.length ? supabase.from("products").select("id, name").in("id", productIds) : Promise.resolve({ data: [] }),
  ]);

  const branchNameById = new Map<string, string>((branches ?? []).map((b: any) => [b.id, b.name]));
  const cashierNameById = new Map<string, string>((cashiers ?? []).map((c: any) => [c.id, c.name]));
  const productNameById = new Map<string, string>((products ?? []).map((p: any) => [p.id, p.name]));
  const itemsBySaleId = new Map<string, any[]>();
  for (const item of items ?? []) {
    const list = itemsBySaleId.get(item.sale_id) ?? [];
    list.push(item);
    itemsBySaleId.set(item.sale_id, list);
  }

  // ---- Detail sheet ----
  const detail = workbook.addWorksheet("Penjualan");
  detail.addRow([businessName]);
  detail.addRow([`Penjualan periode ${req.date_from} s.d. ${req.date_to}`]);
  detail.addRow([]);
  styleHeaderRow(
    detail.addRow(["Tanggal", "Toko", "Kasir", "Produk", "Qty", "Harga Satuan", "Subtotal", "Pembayaran"]),
  );

  for (const sale of sales ?? []) {
    const saleItems = itemsBySaleId.get(sale.id) ?? [];
    for (const item of saleItems) {
      const row = detail.addRow([
        sale.created_at,
        branchNameById.get(sale.branch_id) ?? sale.branch_id,
        cashierNameById.get(sale.cashier_id) ?? sale.cashier_id,
        productNameById.get(item.product_id) ?? item.product_id,
        item.quantity,
      ]);
      addNumberCell(row, 6, Number(item.unit_price));
      addNumberCell(row, 7, Number(item.subtotal));
      row.getCell(8).value = sale.payment_method;
    }
  }
  detail.columns = [
    { width: 22 },
    { width: 18 },
    { width: 18 },
    { width: 26 },
    { width: 8 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
  ];

  // ---- Omzet per toko sheet ----
  const summary = workbook.addWorksheet("Omzet per Toko");
  summary.addRow([businessName]);
  summary.addRow([`Omzet per toko — periode ${req.date_from} s.d. ${req.date_to}`]);
  summary.addRow([]);
  styleHeaderRow(summary.addRow(["Toko", "Jumlah Transaksi", "Total Omzet"]));

  const omzetByBranch = new Map<string, { count: number; total: number }>();
  for (const sale of sales ?? []) {
    const existing = omzetByBranch.get(sale.branch_id) ?? { count: 0, total: 0 };
    existing.count += 1;
    existing.total += Number(sale.total_amount);
    omzetByBranch.set(sale.branch_id, existing);
  }
  for (const [branchId, agg] of omzetByBranch.entries()) {
    const row = summary.addRow([branchNameById.get(branchId) ?? branchId, agg.count]);
    addNumberCell(row, 3, agg.total);
  }
  summary.columns = [{ width: 24 }, { width: 18 }, { width: 18 }];
}

// ---------------------------------------------------------------------------

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: ExportReportRequest;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }

  const { report_type, date_from, date_to, branch_id, warehouse_id } = body;

  if (report_type !== "journal" && report_type !== "stock" && report_type !== "sales") {
    return errorResponse("report_type must be 'journal', 'stock', or 'sales'");
  }
  if (!date_from || !date_to) {
    return errorResponse("date_from and date_to are required");
  }

  try {
    const supabase = createAdminClient();
    const businessName = (await getAppSetting(supabase, APP_SETTING_KEYS.businessName)) ?? "Azza Frozen Food";

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Azza Frozen Food System";
    workbook.created = new Date();

    if (report_type === "journal") {
      await buildJournalReport(workbook, supabase, body, businessName);
    } else if (report_type === "stock") {
      await buildStockReport(workbook, supabase, body, businessName);
    } else {
      await buildSalesReport(workbook, supabase, body, businessName);
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    const fileBlob = new Blob([arrayBuffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    const fileName = `${report_type}_${date_from}_${date_to}_${Date.now()}.xlsx`;
    const path = `${report_type}/${fileName}`;

    const { error: uploadError } = await supabase.storage.from("reports").upload(path, fileBlob, {
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      upsert: false,
    });
    if (uploadError) throw uploadError;

    const { data: signed, error: signError } = await supabase.storage
      .from("reports")
      .createSignedUrl(path, 60 * 60); // 1 hour
    if (signError) throw signError;

    return jsonResponse({ url: signed.signedUrl });
  } catch (err) {
    console.error("[export-report] error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal error", 500);
  }
});
