# Open Decisions

> **Baca file ini sebelum mulai coding.** Item di bawah belum final — implementasikan sebagai **config yang bisa diubah lewat tabel `app_settings` atau panel admin**, JANGAN di-hardcode ke logika aplikasi. Kalau ada asumsi yang harus diambil untuk bisa jalan, catat di komentar kode dengan tag `// TODO(open-decision): ...` supaya gampang dicari nanti.

## 1. Threshold Nominal Write-off

- **Status:** desain approval-nya (per-lokasi: Kepala Gudang/Kepala Cabang, eskalasi ke Owner) sudah dikonfirmasi benar oleh owner.
- **Yang belum ada:** angka nominal spesifik untuk kapan eskalasi ke Owner terjadi.
- **Default sementara:** semua write-off tetap perlu approval Kepala Gudang/Cabang (tidak ada auto-approve), belum ada auto-eskalasi ke Owner berdasarkan nominal.
- **Implementasi:** key `write_off_escalation_threshold` di `app_settings`, nullable/0 sampai owner isi.

## 2. Alamat Lengkap 3 Toko + 3 Gudang

- **Status:** belum ada, field `address` di `branches`/`warehouses` nullable dulu.
- **Dampak:** tidak blocking untuk mulai build — bisa diisi owner sendiri lewat Setup Wizard kapan saja.

## 3. Nama Usaha / Entitas Legal Resmi

- **Status:** belum dikonfirmasi. Nama "Azza Frozen Food" adalah **brand**, kemungkinan bukan nama legal entitas owner (brand ini dilisensikan ke banyak pemilik berbeda — jangan asumsikan owner ini adalah pemilik brand aslinya).
- **Dampak:** field `business_name` di level app config (bukan di tabel manapun secara spesifik — taruh di `app_settings` atau tabel `business_profile` kalau perlu), dipakai untuk header laporan/struk. Bisa pakai "Azza Frozen Food" sebagai display name sementara, tapi jangan hardcode di tempat yang sulit diganti (mis. jangan di-hardcode ke nama file laporan, database schema, dsb).

## 4. Grosir & Sewa Gudang Freezer

- **Status:** ditemukan dari deskripsi brand secara umum di riset publik, **belum dikonfirmasi berlaku untuk owner ini**.
- **Dampak ke scope:** JANGAN bangun modul untuk ini di versi awal. Kalau owner konfirmasi ini bagian dari operasionalnya, perlu requirement gathering terpisah (beda model data — grosir butuh harga tier/qty besar, sewa gudang freezer butuh modul rental yang sama sekali berbeda dari retail POS).

## 5. Daftar Produk Aktual

- **Status:** kategori produk di `00-PRD.md` §3 adalah **dugaan dari brand secara umum**, bukan konfirmasi daftar SKU aktual milik owner.
- **Dampak:** jangan pre-seed database dengan asumsi daftar produk spesifik — biarkan owner input sendiri lewat Setup Wizard atau kasih spreadsheet template kosong untuk diisi sebelum go-live.

## 6. Alur Retur (belum dispesifikasikan)

- **Status:** retur disebut sebagai transaksi inti di `00-PRD.md` §2 (jual/beli/transfer/**retur**/write-off wajib auto-jurnal), dan mapping jurnalnya sudah ada di `02-BUSINESS-RULES.md` §2 — tapi **belum ada spesifikasi operasional sama sekali**: tidak ada API endpoint, tabel/schema pencatatan event, flow/UI kasir, baris RBAC, acceptance criteria, atau validation rules.
- **Yang belum diputuskan:**
  - Retur wajib merujuk transaksi `sales` asli, atau bisa retur lepas (tanpa bukti transaksi)?
  - Partial return (sebagian item/qty) diperbolehkan, atau harus retur seluruh transaksi?
  - Stok yang kembali masuk ke batch mana — batch asal (kalau belum expired) atau batch/kondisi baru (kalau mau di-write-off langsung karena rusak)?
  - Perlu approval (kayak write-off), atau kasir boleh proses langsung tanpa approval?
  - Ada batas waktu retur (mis. maks H+berapa hari dari tanggal jual)?
  - Siapa yang berwenang menerima retur — kasir cabang tempat retur terjadi, atau harus cabang tempat beli asal?
- **Dampak:** JANGAN bangun modul retur sampai owner konfirmasi aturan-aturan di atas — desain jurnal yang sudah ada (`02` §2) tetap valid sebagai target akhir, tapi alur input/approval/schema-nya baru bisa dispesifikasikan detail setelah owner jawab.

## 7. Checklist Sebelum Go-Live

- [ ] Owner isi alamat 3 toko + 3 gudang
- [ ] Owner konfirmasi nama usaha resmi untuk header laporan
- [ ] Owner tentukan threshold nominal write-off
- [ ] Owner konfirmasi status grosir/sewa gudang freezer (in-scope atau tidak)
- [ ] Owner/tim input daftar produk aktual (bukan dugaan dari riset publik)
- [ ] Template pesan WhatsApp sudah disubmit & approved di Meta Business Suite
- [ ] Saldo awal (opening balance) per akun diinput sebelum transaksi pertama tercatat
- [ ] Owner konfirmasi aturan alur retur (rujuk sale asli, partial, approval, batas waktu, batch restock) — lihat §6
