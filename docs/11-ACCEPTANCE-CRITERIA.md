# Acceptance Criteria per Fitur

> Kriteria "dianggap selesai" per fitur — supaya coding agent (dan tester) bisa self-verify. Format: fitur → checklist kondisi yang harus terpenuhi.

## Setup Toko & Gudang
- [ ] Owner bisa buat toko baru (nama minimal, alamat/telepon opsional) dan langsung muncul di daftar.
- [ ] Owner bisa buat gudang baru dengan cara yang sama.
- [ ] Owner bisa tambah lokasi baru kapan saja setelah setup awal (bukan cuma sekali di wizard).
- [ ] Owner bisa invite user, assign role + lokasi; validasi role gudang wajib punya `warehouse_id`, role cabang wajib `branch_id`.
- [ ] Tidak ada batas maksimal jumlah toko/gudang.

## POS / Kasir
- [ ] Kasir bisa cari produk (search) dan scan barcode manufaktur untuk menambah ke keranjang.
- [ ] Transaksi bisa diselesaikan dengan metode Tunai/EDC/QRIS; untuk tunai, kembalian dihitung otomatis.
- [ ] **Transaksi berhasil dan tersimpan meski device offline** — UI tidak blocking, kasir bisa lanjut transaksi berikutnya.
- [ ] Saat online kembali, transaksi offline tersinkron otomatis tanpa duplikat.
- [ ] Stok toko berkurang otomatis (FEFO, batch tertua duluan) tanpa kasir memilih batch manual.
- [ ] Jurnal penjualan + HPP ter-generate otomatis (verifikasi di data jurnal server).
- [ ] Riwayat transaksi hari ini bisa dilihat kasir, termasuk menandai yang belum sync.

## Goods Receipt & Batch QR
- [ ] Staf gudang input produk + jumlah karton + isi/karton + tanggal expired + **harga beli per pack** → sistem generate QR unik.
- [ ] **Berfungsi penuh offline** — QR ter-render & bisa diprint dari data lokal tanpa perlu online (lihat `02` §1).
- [ ] QR berisi `batch_id` (uuid, primary lookup key) + `product_id` + `batch_code` + `expiry_date` (format `02` §1) dan bisa diprint.
- [ ] Stok gudang bertambah sesuai total pack (karton × isi).
- [ ] Jurnal penerimaan (persediaan gudang / utang usaha) ter-generate otomatis dengan nilai `received_qty × purchase_price`, setelah data sync ke server.
- [ ] `batch_code` unik per `(warehouse_id, batch_code)` dengan format `B{YYYYMMDD}-{urutan}` — bukan unik global; kalau bentrok antar-device offline, server auto-koreksi dengan suffix (bukan reject).

## Transfer & FEFO
- [ ] Staf pilih tujuan + produk + qty → sistem tampilkan rekomendasi batch FEFO (expired terdekat duluan) sebagai preview.
- [ ] Submit transfer insert row `transfers` (bukan `stock_movements` langsung) berstatus `pending_approval`, stok belum bergerak sampai di-approve.
- [ ] Setelah approve Kepala Gudang, FEFO dialokasikan ulang final → satu row `stock_movements` per batch (bisa >1 kalau split) → stok pindah dari asal ke tujuan + jurnal transfer ter-generate per batch.
- [ ] Kalau stok tidak cukup, sistem block (tidak boleh oversell di jalur normal).

## Write-off
- [ ] Bisa dilaporkan dari gudang (staf/kepala gudang) maupun toko (kasir/kepala cabang).
- [ ] Masuk status `pending_approval`, approver sesuai lokasi (Kepala Gudang / Kepala Cabang).
- [ ] `estimated_loss_value` dihitung otomatis (qty × `batches.purchase_price`, cost bukan harga jual).
- [ ] Setelah approve, stok berkurang + jurnal beban susut ter-generate.
- [ ] Threshold eskalasi ke Owner terbaca dari config (bukan hardcode) — lihat `08`.

## Approval Flow
- [ ] Approver dapat notifikasi in-app + WhatsApp saat ada yang perlu di-approve.
- [ ] Approve/reject mengubah status dan menjalankan/membatalkan efek dengan benar.
- [ ] Reject mengirim notifikasi balik ke pelapor.
- [ ] User hanya bisa approve item dalam scope lokasinya (RLS + UI).

## Pembukuan Otomatis
- [ ] Setiap event transaksi menghasilkan `journal_entries` + `journal_lines` yang balance (debit = credit).
- [ ] Trigger `check_journal_balance` menolak jurnal yang tidak balance.
- [ ] Neraca menampilkan Total Aset = Total Kewajiban + Ekuitas (balance).
- [ ] Laba-Rugi menghitung Laba Kotor & Laba Bersih dengan benar (`10`).
- [ ] Owner bisa export laporan ke Excel dengan format angka Indonesia.
- [ ] Saldo awal bisa diinput sebagai opening balance entry.

## Notifikasi
- [ ] Notifikasi tercatat di tabel `notifications` (in-app source of truth) terlepas dari status kirim WA.
- [ ] WA terkirim via Meta Cloud API dari nomor pengirim terpisah.
- [ ] Alert stok rendah & expired maksimal 1x/hari per item (tidak spam).
- [ ] Kasir & staf gudang cukup dapat in-app; owner & kepala lokasi dapat WA.

## Dashboard Owner
- [ ] Menampilkan konsolidasi omzet semua toko + nilai stok semua gudang.
- [ ] Drill-down per lokasi berfungsi.
- [ ] Alert aktif (expired, low stock, discrepancy) tampil dan bisa diklik ke detail.
- [ ] Grafik tren omzet render dengan token warna chart.
- [ ] Realtime update tanpa refresh manual saat ada transaksi/notif baru.

## RBAC / Keamanan
- [ ] Kasir tidak bisa akses data toko lain / gudang / laporan keuangan.
- [ ] Kepala cabang/gudang hanya lihat scope lokasinya.
- [ ] Owner lihat semua.
- [ ] Jurnal & batch hanya bisa ditulis lewat Edge Function, tidak bisa insert manual dari client walau RLS mengizinkan SELECT.

## Offline-First
- [ ] POS & aplikasi gudang render penuh & berfungsi tanpa internet.
- [ ] Perubahan offline masuk antrean lokal dan sync otomatis saat online.
- [ ] Konflik stok (2 device jual barang terakhir) di-handle: transaksi diterima, discrepancy di-flag ke owner (tidak auto-reject).
- [ ] Setelah storage lokal terhapus (iOS eviction), app re-sync dari server saat online dengan indikator loading.

## PWA / iOS
- [ ] App bisa di-Add to Home Screen dan buka dalam standalone mode.
- [ ] Banner "Add to Home Screen" muncul hanya di iOS yang belum standalone.
- [ ] Manifest & HTTPS terpenuhi; Lighthouse PWA audit pass.
- [ ] Push notif (kalau diaktifkan) hanya diminta setelah standalone + interaksi user, dengan fallback WA sebagai channel utama.
