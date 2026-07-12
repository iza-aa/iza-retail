# UI Flows per Role

> Semua screen pakai komponen shadcn/ui, tokens dari `03-ARCHITECTURE.md` §3. Semua screen transaksional (POS, Gudang) harus tetap render & berfungsi penuh tanpa koneksi internet.

## 1. Setup Wizard (khusus Owner, jalan sekali di awal + reusable untuk nambah lokasi)

1. **Login/Register Owner** (Supabase Auth).
2. **Setup Toko** — form berulang: nama toko, alamat, telepon → simpan, bisa tambah lagi ("+ Tambah Toko Lain"). Minimal 1, tidak ada batas maksimal.
3. **Setup Gudang** — sama seperti toko.
4. **Setup User** — invite Kepala Gudang/Cabang, Staf Gudang, Kasir per lokasi (opsional dilakukan belakangan, tidak blocking).
5. **Setup Produk Awal** (opsional saat setup, bisa nambah manual belakangan) — nama, kategori, barcode manufaktur, harga, berat, no. BPOM.
6. Selesai → redirect ke Dashboard Owner.

**Modul ini juga bisa diakses ulang kapan saja** dari menu Owner ("Kelola Toko & Gudang") — bukan cuma one-time wizard, karena owner bebas nambah lokasi kapan saja.

## 2. Kasir — POS

- **Layar utama:** grid/list produk (search + kategori filter) atau scan barcode langsung (kamera aktif).
- Scan/klik produk → masuk keranjang, quantity adjustable.
- **Checkout:** pilih metode bayar (Tunai/EDC/QRIS) → input nominal diterima (untuk tunai, hitung kembalian) → konfirmasi.
- Transaksi tersimpan lokal instan (indikator kecil "tersimpan, akan sync" kalau lagi offline — **jangan blocking**, kasir tetap bisa lanjut transaksi berikutnya).
- **Cetak/kirim struk** (opsional: print thermal / kirim link digital).
- **Riwayat transaksi hari ini** — bisa dilihat kasir untuk cross-check, termasuk yang belum sync.
- **Lapor Write-off (terbatas)** — kasir bisa lapor barang rusak/kadaluarsa yang ditemukan di toko: pilih produk (atau scan barcode) → input qty & alasan (expired/rusak/lain) → submit untuk approval Kepala Cabang. Sama seperti flow write-off gudang (Bagian 3), tapi dari sisi toko.

## 3. Staf Gudang

- **Goods Receipt:** pilih produk → input jumlah karton, isi per karton, tanggal expired (dari kemasan) → submit → tampilkan QR untuk diprint & ditempel di karton.
- **Put-away:** scan QR batch → catat lokasi rak (opsional, kalau gudang mau tracking posisi rak).
- **Stok Opname:** list produk per lokasi dengan qty sistem vs input manual hasil hitung fisik → highlight selisih.
- **Picking untuk Transfer:** pilih tujuan (toko/gudang lain) + produk + qty → sistem tampilkan rekomendasi batch (FEFO, otomatis dari `/allocate-fefo`) → staf scan QR batch yang direkomendasikan untuk konfirmasi → submit (masuk status `pending_approval` kalau di atas threshold).
- **Write-off:** scan QR batch (atau pilih manual kalau QR rusak/hilang) → input qty & alasan (expired/rusak/lain) → submit untuk approval.

## 4. Kepala Gudang / Kepala Cabang

- **Dashboard lokasi:** stok saat ini, transaksi hari ini (untuk Kepala Cabang: omzet toko), approval pending.
- **Approval queue:** list transfer & write-off yang perlu keputusan → detail (siapa lapor, produk, qty, alasan/tujuan) → approve/reject dengan catatan opsional.
- **Request restock** (Kepala Cabang → ke gudang): pilih produk & qty yang dibutuhkan → kirim request ke gudang terkait.

## 5. Owner — Dashboard

- **Ringkasan konsolidasi:** omzet semua toko, stok semua gudang, alert aktif (expired mendekati, stok rendah, discrepancy).
- **Drill-down per lokasi:** klik toko/gudang tertentu untuk detail.
- **Laporan keuangan:** neraca, laba-rugi ringkas, tombol export Excel.
- **Approval queue (opsional turun tangan langsung)** — kalau ada yang eskalasi ke Owner (di atas threshold).
- **Kelola Toko & Gudang** — akses ke Setup Wizard mode "tambah lokasi baru".
- **Kelola User** — invite/nonaktifkan user, assign role & lokasi.
- **Notifikasi center** — riwayat semua notifikasi in-app.

## 6. Komponen Bersama

- **QR Scanner overlay** — dipakai di banyak tempat (goods receipt confirm, picking, put-away), harus reusable component, akses kamera device.
- **Offline indicator** — badge kecil di header, non-intrusive, tidak boleh mengganggu alur kerja (lihat prinsip di `03-ARCHITECTURE.md`).
- **Approval badge/notification bell** — muncul di semua role yang punya kewenangan approve.
