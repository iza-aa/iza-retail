# PRD — Sistem POS & Manajemen Gudang Frozen Food

> Baca urutan: `README.md` → `00-PRD.md` → `01-DATABASE-SCHEMA.md` → `02-BUSINESS-RULES.md` → `03-ARCHITECTURE.md` → `04-API-SPEC.md` → `05-UI-FLOWS.md` → `05b-UI-SPEC.md` → `06-ROLES-PERMISSIONS.md` → `07-NOTIFICATIONS.md` → `08-OPEN-DECISIONS.md` → `09-POWERSYNC-CONFIG.md` → `10-FINANCIAL-REPORTS.md` → `11-ACCEPTANCE-CRITERIA.md` → `12-SEED-DATA.md` → `13-VALIDATION-RULES.md`. Baca `08-OPEN-DECISIONS.md` sebelum mulai coding — ada beberapa nilai yang WAJIB dibuat sebagai config, bukan hardcoded.

## 1. Konteks Bisnis

- Owner mengoperasikan **3 toko (cabang) + 3 gudang**, semua aset pribadi miliknya. Beroperasi dengan brand "Azza Frozen Food" (brand dibeli/dilisensikan — bukan cabang dari jaringan pusat, jadi sistem ini scope-nya khusus untuk aset owner ini saja).
- Owner **bebas menambah toko/gudang kapan saja** — sistem harus mendukung ini secara self-service (lihat modul Setup, Bagian 5).
- Kondisi saat ini: pembukuan manual (Excel/buku). Tidak ada sistem lama untuk migrasi.
- Internet di lokasi cabang/gudang **bervariasi** (kadang stabil, kadang tidak) → seluruh aplikasi transaksional **wajib offline-first**.

## 2. Tujuan Produk

1. Otomatisasi pembukuan — setiap transaksi (jual, beli, transfer, retur, write-off) otomatis menghasilkan jurnal akuntansi. Owner (bukan staf finance — role ini tidak ada) yang jadi pemilik & pengawas pembukuan.
2. Visibilitas stok real-time lintas 3 toko + 3 gudang.
3. Pelacakan barang berbasis scan dengan info batch & expired (bukan cuma barcode produk) untuk mendukung FEFO.
4. Minimalkan kerugian dari barang kadaluarsa.
5. Dashboard terpusat untuk owner, bisa diakses tanpa buka laptop tiap saat (notifikasi WhatsApp untuk hal-hal urgent).

## 3. Produk (Product Master Data)

- Kategori (dugaan awal dari riset brand publik, **perlu dikonfirmasi ke owner untuk daftar aktual**): olahan ayam (nugget, ayam kress, sosis), olahan seafood (bakso ikan, bakso udang, tahu bakso seafood).
- Satuan jual: **pack/pcs dengan berat tetap** (mis. 500gr), bukan ditimbang di kasir. Berat adalah atribut informasi, bukan basis harga.
- Setiap produk **sudah punya barcode manufaktur** (EAN dari pabrik) — ini dipakai untuk lookup produk & transaksi POS.
- Produk **juga punya kode QR custom per-batch** (lihat Bagian 4) — dipakai untuk tracking internal (gudang), bukan untuk transaksi jual di kasir.
- Field wajib per produk: nama, kategori, SKU internal, barcode manufaktur, harga jual (**sama di semua cabang**, tidak ada harga per-lokasi), berat per pack, nomor izin edar BPOM, tanggal kadaluarsa izin edar BPOM.

## 4. Barcode & Batch Tracking

- **Barcode manufaktur** (sudah ada di kemasan): dipakai untuk (a) lookup/identifikasi produk di master data, (b) scan di POS saat checkout.
- **Kode QR custom (batch code)**: digenerate otomatis oleh sistem saat goods receipt di gudang. Payload berisi `product_id + batch_number + expiry_date` (format detail di `02-BUSINESS-RULES.md`).
- **Granularitas label: per dus/karton** (bukan per pack individual) — 1 QR mewakili 1 batch yang diterima dalam satu penerimaan, ditempel di kartonnya. Alasan: efisiensi tenaga kerja tim kecil, dan kemasan pack sudah punya tanggal expired tercetak dari pabrik (wajib BPOM) untuk pengecekan manual di rak.
- Kode batch dipakai untuk: penerimaan barang, put-away, picking (FEFO), transfer gudang↔toko. **Tidak** dipakai di POS — kasir tetap scan barcode produk biasa, sistem otomatis alokasi dari batch tertua (FEFO) di background.
- Scan pakai **kamera HP/tablet** — tidak ada hardware scanner khusus.

## 5. Modul Utama

| Modul | Ringkasan |
|---|---|
| **Setup Toko & Gudang** | Onboarding inti — owner input toko/gudang yang dia punya (mulai 3+3), bisa nambah kapan saja tanpa minta developer. |
| **POS (Kasir)** | Transaksi jual, scan barcode produk, metode bayar (Tunai/EDC/QRIS), cetak/kirim struk, offline-capable penuh. |
| **Manajemen Gudang** | Goods receipt (generate kode batch), put-away, stok opname, picking FEFO, transfer ke toko/gudang lain. |
| **Write-off** | Pencatatan barang rusak/kadaluarsa dari gudang maupun toko, dengan approval berjenjang. |
| **Pembukuan Otomatis** | Jurnal otomatis dari semua event transaksi, laporan keuangan, export ke Excel. |
| **Dashboard Owner** | Ringkasan performa per toko/gudang, konsolidasi, alert stok & expired. |
| **Notifikasi** | Kombinasi in-app (source of truth) + WhatsApp (channel utama untuk owner). |
| **Manajemen User & Role** | RBAC — lihat `06-ROLES-PERMISSIONS.md`. |

## 6. Kontrol Internal

- **Tidak ada role Finance terpisah.** Owner sendiri yang pegang pembukuan & jadi eskalasi approval tertinggi.
- Approval transfer besar antar gudang/cabang → **Kepala Gudang**.
- Approval write-off → penanggung jawab lokasi kejadian (**Kepala Gudang** untuk gudang, **Kepala Cabang** untuk toko), dengan **threshold nominal configurable** (lihat `08-OPEN-DECISIONS.md` — angka belum final, desain approval-nya sudah dikonfirmasi benar oleh owner).
- Expired/rusak bisa terjadi di gudang **maupun** toko — approval flow harus mendukung keduanya secara simetris.

## 7. Pembayaran

- 3 jalur: **Tunai, EDC (kartu debit/kredit), QRIS** (QRIS juga otomatis mencakup pembayaran e-wallet — tidak perlu integrasi e-wallet terpisah).
- Tidak perlu integrasi payment gateway kompleks — EDC fisik yang handle proses pembayaran non-tunai, sistem cukup mencatat metode & nominal per transaksi.

## 8. Non-Fungsional

- **Offline-first wajib** di POS dan aplikasi gudang — lihat `03-ARCHITECTURE.md` untuk strategi teknis (PowerSync + Supabase).
- **Export ke Excel** untuk laporan keuangan & stok — fitur wajib, bukan opsional.
- Notifikasi kombinasi **WhatsApp (prioritas untuk owner) + in-app (source of truth)**.

## 9. Di Luar Scope (untuk versi awal)

- Payment gateway/API terintegrasi ke EDC (dicatat manual dulu).
- Grosir & sewa gudang freezer sebagai lini bisnis terpisah — **statusnya belum dikonfirmasi**, jangan dibangun sampai owner konfirmasi ini bagian dari sistem yang sama atau tidak (lihat `08-OPEN-DECISIONS.md`).
- Tracking batch di level pack individual (baru di-scope di level karton untuk saat ini).
