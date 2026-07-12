# UI Spec Detail (Layout + Komponen shadcn per Screen)

> Pasangan dari `05-UI-FLOWS.md` (alur) dan `03-ARCHITECTURE.md` §3 (design token). File ini menerjemahkan tiap screen jadi layout konkret + komponen shadcn/ui spesifik. **Semua komponen dari shadcn/ui — tidak ada custom dari nol.** Token (font Plus Jakarta Sans untuk semua role, radius 0, warna oklch, light/dark) sudah final di `globals.css`.

## 0. Prinsip Global

- **Radius 0 di mana-mana** — semua Card, Button, Input, Badge bersudut tajam. Konsisten, jangan ada rounded.
- **Angka & kode pakai `font-mono`** — harga, qty, SKU, kode batch, nominal jurnal. Teks biasa pakai `font-sans`. Heading besar dashboard boleh `font-serif` selektif. Semua tiga class mengarah ke font family yang sama: **Plus Jakarta Sans**.
- **Target device beda per role:**
  - POS & aplikasi gudang → **mobile/tablet-first** (kasir & staf pakai HP/tablet, butuh kamera untuk scan). Tombol besar, touch-friendly, minim ketik.
  - Dashboard owner & approval → **desktop-first** (tapi tetap responsive).
- **Dark mode** didukung penuh (token sudah ada) — sediakan toggle di user menu.
- **Offline indicator** wajib ada di shell (lihat §1).

## 1. App Shell (semua role)

| Region | Komponen shadcn | Catatan |
|---|---|---|
| Navigasi utama | `Sidebar` (desktop) / `Sheet` sebagai drawer (mobile) | Menu item difilter per role (lihat `06-ROLES-PERMISSIONS.md`). Owner lihat semua, kasir cuma POS. |
| Header bar | `Separator` + layout flex | Berisi: judul halaman, offline indicator, notification bell, user menu |
| Offline indicator | `Badge` (variant `secondary`/`outline`) + `Tooltip` | Kecil, non-intrusive. Teks "Offline — akan sync" saat putus. Jangan blocking. |
| Notification bell | `Button` (ghost, icon) + `Popover` berisi `Scroll Area` daftar notif | Badge angka jumlah unread menempel di ikon |
| User menu | `Dropdown Menu` + `Avatar` | Isi: nama, role, toggle dark mode (`Switch`), logout |
| Toast/feedback | `Sonner` | Untuk konfirmasi aksi ("Transaksi tersimpan", "Transfer diajukan"), error, dll |

## 2. Setup Wizard (Owner)

Layout: multi-step, terpusat (max-width container, tidak pakai sidebar penuh).

| Elemen | Komponen | Catatan |
|---|---|---|
| Indikator langkah | `Tabs` (horizontal, disabled manual switch) atau stepper custom dari `Separator` + `Badge` bernomor | Step: Toko → Gudang → User → Produk |
| Form tambah toko/gudang | `Card` per entri + `Form` (`Input`, `Label`) | Field: nama, alamat (`Textarea`), telepon |
| Tombol tambah entri | `Button` (outline) "+ Tambah Toko Lain" | Menambah `Card` baru secara dinamis |
| Daftar entri tersimpan | `Table` ringkas atau list `Card` | Bisa edit/hapus per baris (`Button` ghost icon) |
| Navigasi wizard | `Button` "Kembali" (outline) + "Lanjut" (default) | |
| Invite user | `Form` + `Select` (pilih role) + `Select` (pilih lokasi) | Role & lokasi dari enum di skema |

> Modul ini reusable sebagai "Kelola Toko & Gudang" — mode edit membuka `Dialog` atau halaman yang sama tanpa stepper.

## 3. POS / Kasir (mobile/tablet-first)

Layout: split — area produk (kiri/atas) + keranjang (kanan/bawah). Di mobile, keranjang jadi `Drawer` yang naik dari bawah.

| Elemen | Komponen | Catatan |
|---|---|---|
| Search produk | `Input` (dengan ikon search) atau `Command` untuk search cepat | |
| Filter kategori | `Tabs` atau `Toggle Group` (horizontal scroll) | |
| Tombol scan | `Button` (besar, icon kamera) → buka `Dialog` berisi scanner overlay (§9) | |
| Grid produk | `Card` per produk (nama, harga `font-mono`, gambar opsional) dalam grid | Tap = tambah ke keranjang. Tombol besar, touch-friendly. |
| Keranjang | `Sheet`/`Drawer` (mobile) atau panel tetap (tablet landscape) | List item + qty stepper |
| Item keranjang | Baris: nama + `Button` +/- qty + subtotal (`font-mono`) | |
| Total | `Card` footer, angka besar `font-mono` | |
| Pilih metode bayar | `Radio Group` atau 3 `Button` besar (Tunai/EDC/QRIS) | |
| Input tunai & kembalian | `Input` (numeric) + tampilan kembalian `font-mono` | Muncul hanya kalau metode = Tunai |
| Konfirmasi | `Button` besar "Bayar" → sukses `Sonner` toast | |
| Struk | `Dialog` preview + tombol print/kirim | |
| Riwayat hari ini | `Table` (`Scroll Area`) accessible dari tab/menu | Tandai yang belum sync dengan `Badge` |
| Lapor write-off (terbatas) | `Button` (outline, di menu/tab POS) → `Dialog`: `Combobox`/scan produk + `Input` qty + `Select` alasan (expired/rusak/lain) → submit | Masuk approval queue Kepala Cabang, sama pola dengan write-off gudang (§4) |

## 4. Staf Gudang (mobile-first, kamera aktif)

### Goods Receipt
| Elemen | Komponen | Catatan |
|---|---|---|
| Pilih produk | `Combobox` (search + pilih dari master) | |
| Input karton/isi/expired/harga | `Form` (`Input` numeric untuk karton, isi per karton, harga beli per pack, `Date Picker` untuk expired) | Sistem hitung total pack & total nilai penerimaan otomatis, tampilkan preview |
| Submit | `Button` "Terima & Buat Label" | |
| Hasil QR | `Dialog` berisi QR code besar + `Button` print + info batch (`font-mono`) | Render QR pakai library (mis. `qrcode.react`) |

### Put-away / Stok Opname / Picking / Write-off
| Screen | Komponen kunci | Catatan |
|---|---|---|
| Put-away | Tombol scan (`Dialog` scanner) + `Input` lokasi rak (opsional) | |
| Stok opname | `Table`: qty sistem vs `Input` qty fisik, selisih di-highlight (`Badge` destructive kalau beda) | |
| Picking transfer | `Select` tujuan + `Combobox` produk + `Input` qty → tampilkan rekomendasi batch FEFO dalam `Card`/`Alert` → scan konfirmasi | Batch FEFO dari `/allocate-fefo`, ditandai jelas mana yang harus diambil |
| Write-off | Scan/pilih batch + `Input` qty + `Select` alasan (expired/rusak/lain) → submit | Masuk approval queue |

## 5. Kepala Gudang / Kepala Cabang

| Elemen | Komponen | Catatan |
|---|---|---|
| Dashboard lokasi | Grid `Card` metrik (stok, transaksi/omzet hari ini, approval pending) | Angka `font-mono` |
| Approval queue | `Table` atau list `Card` | Kolom: pelapor, produk, qty, alasan/tujuan, tanggal |
| Detail approval | `Dialog` atau `Sheet` | Tombol Approve (default) / Reject (destructive) + `Textarea` catatan opsional |
| Konfirmasi reject | `Alert Dialog` | Cegah salah klik |
| Request restock (Kepala Cabang) | `Form`: `Combobox` produk + `Input` qty → kirim | |

## 6. Owner — Dashboard (desktop-first)

| Elemen | Komponen | Catatan |
|---|---|---|
| Ringkasan konsolidasi | Grid `Card` KPI (total omzet, jumlah transaksi, nilai stok, alert aktif) | Angka besar `font-mono`, heading `font-serif` opsional |
| Grafik | `Chart` (shadcn chart, berbasis Recharts) | Tren omzet, pakai `--chart-1` s.d. `--chart-5` dari token |
| Alert aktif | `Alert` (destructive untuk expired/discrepancy, default untuk low stock) | List ringkas, klik → detail |
| Drill-down per lokasi | `Tabs` (per toko/gudang) atau `Select` lokasi | |
| Tabel data | `Data Table` (dengan sort/filter/pagination) | Untuk transaksi, stok, jurnal |
| Laporan keuangan | `Tabs` (Neraca / Laba-Rugi) + `Table` | Angka `font-mono` |
| Export Excel | `Button` (outline, icon download) + `Date Picker` range | Panggil `/export-report` |
| Approval eskalasi | Sama seperti §5 approval queue | Cuma yang di atas threshold |
| Kelola user | `Data Table` + `Dialog` tambah/edit + `Switch` aktif/nonaktif | |
| Kelola produk | `Data Table` + `Dialog` form (semua field produk termasuk BPOM) | |
| App settings (threshold dll) | `Form` di halaman settings (`Input`, `Switch`) | Nilai configurable dari `08-OPEN-DECISIONS.md` |

## 7. Notification Center

| Elemen | Komponen | Catatan |
|---|---|---|
| Daftar notifikasi | `Scroll Area` + list item, unread ditandai `Badge` | Filter per jenis via `Tabs` opsional |
| Item | Ikon jenis + pesan + waktu relatif | Klik → navigate ke entitas terkait |

## 8. Empty & Loading States

| Kondisi | Komponen | Catatan |
|---|---|---|
| Loading data | `Skeleton` | Jangan spinner kosong — pakai skeleton yang menyerupai konten |
| Data kosong | `Card`/ilustrasi + teks + `Button` CTA | Mis. "Belum ada produk. Tambah produk pertama." |
| Error | `Alert` (destructive) + `Sonner` | |

## 9. QR Scanner Overlay (komponen bersama, reusable)

Dipakai di: goods receipt confirm, put-away, picking, write-off.

| Elemen | Komponen | Catatan |
|---|---|---|
| Container | `Dialog` (fullscreen di mobile) | |
| Viewport kamera | `<video>` dari `getUserMedia`, dibungkus `AspectRatio` | Library: `@zxing/library` atau `html5-qrcode` (lihat `03-ARCHITECTURE.md`) |
| Overlay panduan | Frame/garis bidik (CSS) | Bantu user arahkan QR |
| Feedback scan sukses | `Sonner` toast + haptic (kalau didukung) | |
| Fallback manual | `Button` "Input manual" → `Combobox`/`Input` | Kalau QR rusak/hilang atau kamera bermasalah |
| Kondisi minim cahaya | Uji di area freezer | Titik rawan — pastikan library-nya reliable di sini |

## 10. Catatan Responsif & PWA

- POS & gudang: desain **touch-first**, tombol minimal 44×44px, hindari form panjang yang perlu banyak ketik.
- Karena PWA (offline-first), sediakan **banner "Add to Home Screen" khusus iOS** — Apple tidak kasih auto-prompt, dan push notif iOS hanya jalan kalau di-install ke home screen. Banner ini muncul hanya di device iOS yang belum standalone mode. (Detail teknis push iOS ada di catatan arsitektur.)
- Semua screen transaksional harus tetap render penuh tanpa internet — jangan ada layar yang blank saat offline.
