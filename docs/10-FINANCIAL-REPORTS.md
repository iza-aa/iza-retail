# Laporan Keuangan (Neraca & Laba-Rugi)

> Permintaan **utama owner**: pembukuan otomatis. `02-BUSINESS-RULES.md` §2 sudah definisikan mapping jurnal per event; file ini definisikan gimana jurnal itu dihitung jadi laporan keuangan aktual. Semua dihitung dari `journal_entries` + `journal_lines` — single source of truth.

## 1. Prinsip Saldo Akun

Setiap akun punya "normal balance" berdasarkan tipenya di `chart_of_accounts`:

| Tipe akun | Normal balance | Rumus saldo |
|---|---|---|
| `asset` | Debit | Σ debit − Σ credit |
| `expense` | Debit | Σ debit − Σ credit |
| `liability` | Credit | Σ credit − Σ debit |
| `equity` | Credit | Σ credit − Σ debit |
| `revenue` | Credit | Σ credit − Σ debit |

Query saldo per akun (untuk periode/filter tertentu):

```sql
SELECT
  coa.account_code,
  coa.account_name,
  coa.account_type,
  CASE
    WHEN coa.account_type IN ('asset','expense')
      THEN COALESCE(SUM(jl.debit),0) - COALESCE(SUM(jl.credit),0)
    ELSE COALESCE(SUM(jl.credit),0) - COALESCE(SUM(jl.debit),0)
  END AS balance
FROM chart_of_accounts coa
LEFT JOIN journal_lines jl ON jl.account_code = coa.account_code
LEFT JOIN journal_entries je ON jl.journal_entry_id = je.id
WHERE je.entry_date BETWEEN :date_from AND :date_to
  -- filter opsional per lokasi:
  AND (:branch_id IS NULL OR je.branch_id = :branch_id)
  AND (:warehouse_id IS NULL OR je.warehouse_id = :warehouse_id)
GROUP BY coa.account_code, coa.account_name, coa.account_type;
```

## 2. Laba-Rugi (Income Statement)

Untuk periode tertentu (`date_from` s.d. `date_to`).

```
Pendapatan (Penjualan)          = saldo akun 4000        [revenue, normal credit]
Harga Pokok Penjualan (HPP)     = saldo akun 5000        [expense]
─────────────────────────────────────────────
Laba Kotor                      = Pendapatan − HPP

Beban Operasional:
  Beban Susut/Write-off         = saldo akun 5100
  (+ akun expense lain jika ditambahkan)
─────────────────────────────────────────────
Laba Bersih                     = Laba Kotor − Total Beban Operasional
```

**Catatan retur:** retur penjualan didebit ke akun 4000 (kontra revenue, lihat `02` §2), jadi otomatis mengurangi saldo Penjualan — tidak perlu perhitungan terpisah.

**Tampilan (lihat `05b-UI-SPEC.md` §6):** `Tabs` "Laba-Rugi", `Table` dengan angka `font-mono`, rata kanan. Laba Kotor & Laba Bersih di-bold/highlight.

## 3. Neraca (Balance Sheet)

Snapshot per tanggal tertentu (`as_of_date`) — kumulatif dari awal sampai tanggal itu (bukan per periode).

```
ASET
  Aset Lancar:
    Kas                         = saldo akun 1000
    Bank                        = saldo akun 1010
    Persediaan Gudang           = saldo akun 1100
    Persediaan Toko             = saldo akun 1110
  ─────────────────────────────
  Total Aset                    = Σ semua akun asset

KEWAJIBAN
    Utang Usaha                 = saldo akun 2000
  ─────────────────────────────
  Total Kewajiban               = Σ semua akun liability

EKUITAS
    Modal Owner                 = saldo akun 3000
    Laba Berjalan               = (Σ revenue − Σ expense) kumulatif s.d. as_of_date
  ─────────────────────────────
  Total Ekuitas                 = Modal Owner + Laba Berjalan

═════════════════════════════════
CEK: Total Aset  ==  Total Kewajiban + Total Ekuitas   (harus SAMA)
```

**Kenapa "Laba Berjalan" masuk ekuitas:** karena akun revenue/expense tidak di-close ke ekuitas secara real-time (tidak ada proses closing entry otomatis di sistem ini), laba berjalan (revenue − expense kumulatif) ditambahkan ke sisi ekuitas supaya neraca balance. Ini praktik standar untuk laporan interim.

**Validasi wajib:** kalau Total Aset ≠ Total Kewajiban + Ekuitas, ada jurnal yang tidak balance — seharusnya tidak mungkin terjadi kalau trigger `check_journal_balance` (`01` catatan) aktif, tapi tampilkan warning di UI kalau selisih terdeteksi (indikasi bug atau data korup).

## 4. Laporan Tambahan (dari data, bukan jurnal)

Selain 2 laporan akuntansi di atas, dashboard owner (`05b` §6) juga butuh:

| Laporan | Sumber | Catatan |
|---|---|---|
| Omzet per toko | `sales` di-group by `branch_id` | Untuk benchmarking antar toko |
| Nilai stok per lokasi | `stock.quantity` × `batches.purchase_price` (per batch, bukan harga jual) | Real-time |
| Produk terlaris | `sale_items` di-group by `product_id` | Top-N |
| Stock aging / mendekati expired | `batches` join `stock`, urut `expiry_date` | Untuk keputusan diskon/write-off |
| Ringkasan write-off | `write_offs` di-group by periode/lokasi/alasan | Monitor kerugian |

## 5. Export Excel

- Endpoint `/export-report` (`04-API-SPEC.md`) generate `.xlsx` server-side (`exceljs`).
- Sheet terpisah per laporan: Neraca, Laba-Rugi, Omzet per Toko, Stok, dst.
- Format angka Indonesia (pemisah ribuan titik, desimal koma) di sel Excel.
- Header berisi nama usaha (dari `business_name` config, lihat `08` #3), periode, tanggal generate.
- Return signed URL download dari Supabase Storage.

## 6. Saldo Awal (Opening Balance)

- Sebelum transaksi pertama tercatat, owner input saldo awal saat go-live (kas, nilai persediaan existing per gudang/toko) — lihat `08-OPEN-DECISIONS.md` checklist.
- Diinput sebagai satu `journal_entry` khusus `reference_type='opening_balance'`: debit akun persediaan/kas, credit Modal Owner (3000). Lihat `02` §2 baris terakhir.
- Ini bukan migrasi data besar — cuma saldo pembuka standar akuntansi.
