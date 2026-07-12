# Notifikasi

## 1. Channel Strategy

- **In-app = source of truth.** Semua notifikasi WAJIB tercatat di tabel `notifications` terlepas dari berhasil/gagal kirim WA.
- **WhatsApp = channel prioritas untuk Owner** dan untuk item yang butuh aksi cepat (approval, alert kritis). Kepala Gudang/Cabang juga dapat WA untuk approval yang jadi tanggung jawab mereka. Kasir & Staf Gudang cukup in-app (tidak perlu WA — mereka pakai aplikasi terus-menerus selama jam kerja).

## 2. Provider WhatsApp

- **Rekomendasi:** Meta WhatsApp Cloud API (integrasi langsung) atau reseller resmi lokal (mis. Api.co.id) sebagai jalan pintas setup.
- **Hindari:** gateway unofficial (Fonnte, Wablas, whatsapp-web.js, Baileys, dll) — risiko ban, terutama karena use case ini kirim pesan proaktif (bukan cuma balas customer).
- **Nomor pengirim harus nomor terpisah/sekunder** — bukan nomor pribadi siapapun di tim, supaya kalau ada masalah teknis (ban/reset), tidak mengganggu komunikasi harian siapapun. Nomor owner (penerima) sepenuhnya aman, tidak menjalankan automation apapun.
- Kategori pesan di Meta Cloud API: notifikasi ini masuk kategori **utility** (transaksional, bukan marketing) — pastikan template di-submit & approved sebagai utility, bukan marketing, supaya lebih murah dan tidak kena batasan opt-in marketing.

## 3. Template Pesan (Bahasa Indonesia, ringkas untuk WA)

> Placeholder `{...}` diisi dinamis. Semua template harus di-submit ke Meta untuk approval sebelum bisa dipakai kirim pesan business-initiated.

**Write-off butuh approval:**
```
[Azza] Perlu approval write-off
Produk: {product_name}
Jumlah: {qty} pack
Lokasi: {location_name}
Alasan: {reason}
Dilaporkan oleh: {reporter_name}
Buka aplikasi untuk approve/reject.
```

**Transfer butuh approval:**
```
[Azza] Perlu approval transfer
Dari: {from_location} → {to_location}
Produk: {product_name} ({qty} pack)
Diajukan oleh: {requester_name}
Buka aplikasi untuk approve/reject.
```

**Alert stok rendah:**
```
[Azza] Stok menipis
{product_name} di {location_name}: sisa {qty} pack
```

**Alert mendekati kadaluarsa:**
```
[Azza] Batch mendekati expired
{product_name} — batch {batch_code}
Expired: {expiry_date} (H-{days_left})
Lokasi: {location_name}
```

**Stock discrepancy (khusus Owner):**
```
[Azza] Ada selisih stok perlu dicek
{product_name} di {location_name}
Sistem vs transaksi: selisih {qty} pack
Kemungkinan penyebab: transaksi offline bersamaan.
```

## 4. Frekuensi & Throttling

- Alert stok rendah & expired: **maksimal 1x per hari per item** (jangan spam kalau kondisi belum berubah) — cek di cron job apakah notifikasi serupa sudah dikirim dalam 24 jam terakhir sebelum kirim ulang.
- Approval request: kirim sekali saat diajukan, boleh reminder 1x setelah 24 jam kalau belum direspon (opsional, fase lanjut).

## 5. Push Notification PWA — Peran & Batasan iOS

- **WhatsApp adalah channel utama, bukan push PWA.** Push notif PWA di iOS ribet syaratnya (harus Add to Home Screen, iOS 16.4+, lewat Safari) dan reliability-nya lebih rendah dari Android — jadi jangan andalkan push PWA untuk hal penting seperti approval. WA yang jadi andalan untuk owner & kepala lokasi.
- **Push PWA cukup jadi pelengkap** — badge angka di ikon home screen (Badge API didukung iOS 16.4+) dan notifikasi in-app. Detail teknis syarat iOS ada di `03-ARCHITECTURE.md` §5.
- **Kalau push PWA diaktifkan:** minta izin hanya setelah app dalam standalone mode + ada interaksi user (tap tombol "Aktifkan Notifikasi"). Sediakan banner edukasi "Add to Home Screen" khusus device iOS (`05b-UI-SPEC.md` §10).
- **Android** lebih mudah — push PWA bisa diminta langsung dari browser, reliability baik. Boleh dijadikan channel tambahan yang lebih diandalkan di Android dibanding iOS.
