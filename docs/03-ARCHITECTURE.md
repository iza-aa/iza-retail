# Architecture

## 1. Stack Keputusan Final

| Layer | Pilihan | Alasan |
|---|---|---|
| Frontend framework | **Next.js** (App Router) | Sudah diputuskan owner/tim |
| UI components | **shadcn/ui — HANYA ini, tidak ada komponen custom dari nol** | Sudah diputuskan; theme file sudah disiapkan (§3) dan cocok langsung dengan shadcn |
| Offline local storage & sync | **PowerSync** (bukan raw IndexedDB) | Sync engine resmi untuk pairing Postgres+offline-first; local SQLite jauh lebih cocok untuk data relasional (jurnal, stok, batch, FEFO join) dibanding raw IndexedDB key-value. Handle queue + conflict resolution otomatis — hemat effort dev besar dibanding bangun sync layer sendiri. |
| Backend/database | **Supabase** (Postgres) | Auth, RLS (pas untuk RBAC di `06-ROLES-PERMISSIONS.md`), auto REST/GraphQL API, realtime, storage. Native integration dengan PowerSync. |
| Barcode/QR scanning | Library berbasis kamera browser — **rekomendasi: `@zxing/library` atau `html5-qrcode`**, keduanya gratis, open-source, jalan di browser via `getUserMedia`, tidak butuh app native. Tim dev pilih salah satu saat implementasi, uji di kondisi minim cahaya (area freezer) sebelum final. | Sudah diputuskan: cukup kamera HP/tablet, tidak perlu hardware scanner |
| Notifikasi WhatsApp | **Meta WhatsApp Cloud API langsung**, atau reseller resmi lokal (mis. Api.co.id) sebagai alternatif setup lebih mudah | Resmi, aman dari ban, murah di volume rendah — lihat detail perbandingan provider di riset sebelumnya (bisa diminta ulang kalau perlu) |
| Export laporan | Generate Excel dari data Supabase — **rekomendasi: library `exceljs` (Node) atau `xlsx`/SheetJS di client** | Fitur wajib, lihat `00-PRD.md` §8 |

## 2. Arsitektur Data Flow

```
┌─────────────────┐        ┌──────────────────┐        ┌─────────────────┐
│  Next.js App     │        │   PowerSync       │        │    Supabase      │
│  (POS, Gudang,   │◄──────►│   (sync engine)   │◄──────►│    (Postgres)    │
│  Dashboard)      │  local │                    │  WAL   │  + Auth + RLS    │
│                  │  SQLite│                    │ replic.│  + Edge Functions│
└─────────────────┘        └──────────────────┘        └─────────────────┘
       │                                                          │
       │ baca/tulis LOKAL selalu (online maupun offline)          │
       │                                                          │
       └── UI tidak pernah nunggu network — instant read/write ───┘
                                                                    │
                                                          ┌─────────▼─────────┐
                                                          │  Meta WhatsApp     │
                                                          │  Cloud API          │
                                                          │  (nomor terpisah,   │
                                                          │  bukan nomor owner) │
                                                          └─────────────────────┘
```

**Prinsip:** aplikasi SELALU baca/tulis ke local SQLite (via PowerSync), tidak pernah langsung ke Supabase dari UI untuk data transaksional. PowerSync yang urus sync di background. Ini yang bikin POS tetap jalan penuh walau internet mati total.

**Kalkulasi berat (jurnal, FEFO re-validation) tetap di server** (Supabase Edge Functions / Postgres functions), dijalankan saat data sync masuk — bukan dihitung ulang di client, supaya konsisten (lihat `02-BUSINESS-RULES.md` §4).

## 3. Design Tokens (sudah final, jangan diubah — kecuali font, lihat catatan)

Sumber: file tema shadcn/ui yang sudah disiapkan (`globals.css`). Ringkasan:

> **Catatan update:** font diganti ke Plus Jakarta Sans per keputusan terbaru (override dari token asli tim). Token lain (radius, warna, shadow) tetap final, jangan diubah.

- **Font:** `Plus Jakarta Sans` dipakai untuk semua role (`--font-sans`, `--font-serif`, `--font-mono`) — satu font family, tanpa alternatif serif/mono terpisah.
- **Radius:** `0rem` di semua elemen — sudut tajam, tidak ada rounded corner. Konsisten di semua komponen shadcn.
- **Warna:** sistem oklch dengan dukungan light/dark mode penuh (`--background`, `--foreground`, `--primary`, `--sidebar`, `--destructive`, `--chart-1` s.d. `--chart-5`, dll — lihat file asli untuk value lengkap).
- **Shadow:** subtle, `shadow-opacity: 0.1`, dipakai konsisten via `--shadow-*` variables.

File `globals.css` lengkap **sudah final dari tim** — copy langsung ke project, jangan generate ulang atau modifikasi value-nya. Karena strukturnya sudah persis convention shadcn/ui (New York style), instalasi komponen shadcn (`npx shadcn add <component>`) akan otomatis pakai token ini tanpa config tambahan.

### Font Loading (WAJIB — CSS cuma deklarasi nama, file font harus di-load sendiri)

`globals.css` hanya mendeklarasikan **nama** font (`--font-sans: "Plus Jakarta Sans"`, dll). File font-nya tidak otomatis ada — harus di-load via `next/font`, kalau tidak browser jatuh ke fallback dan tampilan meleset dari desain.

```tsx
// app/layout.tsx
import { Plus_Jakarta_Sans } from "next/font/google";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta-sans",
});

export default function RootLayout({ children }) {
  return (
    <html lang="id" className={plusJakartaSans.variable}>
      <body>{children}</body>
    </html>
  );
}
```

```css
/* globals.css — override, taruh di :root (dan .dark kalau ada duplikat) */
:root {
  --font-sans: var(--font-plus-jakarta-sans);
  --font-mono: var(--font-plus-jakarta-sans);
  --font-serif: var(--font-plus-jakarta-sans);
}
```

- **Plus Jakarta Sans**: dari `next/font/google`, satu instance font di-load, lalu di-map ke tiga variable (`--font-sans`, `--font-mono`, `--font-serif`) via override CSS di atas — supaya class `font-sans`/`font-mono`/`font-serif` yang sudah dipakai di seluruh UI spec tetap jalan tanpa perlu ganti satu-satu.

## 4. Environment & Konfigurasi

- `app_settings` table (tambahkan ke skema di `01-DATABASE-SCHEMA.md` kalau belum ada) untuk semua nilai yang **configurable, bukan hardcoded** — lihat daftar lengkap di `08-OPEN-DECISIONS.md`. Contoh key: `write_off_escalation_threshold`, `transfer_approval_threshold_qty`, `low_stock_threshold_default`, `expiry_alert_days_before`.
- Kredensial WhatsApp Cloud API, Supabase keys, dll disimpan sebagai environment variables — jangan pernah hardcode di kode aplikasi.

## 5. PWA & Push Notification iOS (penting — banyak jebakan)

Aplikasi ini PWA (offline-first di browser). Push notif di iOS punya syarat ketat yang kalau dilanggar bikin push kelihatan "gagal":

- **iOS 16.4+ wajib** — Push API di iOS baru ada sejak iOS 16.4 (Maret 2023). Per 2026, >95% iPhone sudah memenuhi, jadi bukan hambatan besar.
- **HARUS di-Add to Home Screen** — Push API iOS eksklusif untuk web app yang di-install ke home screen (Safari → Share → Add to Home Screen). Tab browser biasa **tidak** punya akses PushManager. Ini jebakan utama.
- **Wajib lewat Safari untuk install** — semua browser di iOS pakai WebKit; in-app browser (dari WhatsApp/IG) sering menyembunyikan opsi Add to Home Screen.
- **Permission prompt harus dipicu interaksi user** (tap tombol), bukan otomatis saat load.
- **Manifest + HTTPS + standalone mode wajib.**
- **Deteksi eligibility di kode:** cek `window.matchMedia('(display-mode: standalone)').matches` (atau `navigator.standalone`) DAN versi iOS sebelum menampilkan tombol subscribe.
- **Safari 18.4+ Declarative Web Push** menyederhanakan (tanpa service worker) — pertimbangkan, karena service worker listener di iOS kurang reliable.
- **Reliability lebih rendah dari Android** — beberapa kasus push berhenti tiba-tiba. **Karena itu WhatsApp (via Meta Cloud API) adalah channel utama untuk owner; push PWA hanya pelengkap** (badge in-app). Lihat `07-NOTIFICATIONS.md`.
- **Storage eviction** (Cache/IndexedDB/SQLite terhapus setelah app nganggur berminggu-minggu) memengaruhi offline-first — mitigasi ada di `09-POWERSYNC-CONFIG.md` §5.
- **Banner "Add to Home Screen" khusus iOS** wajib disediakan (Apple tidak kasih auto-prompt), muncul hanya di device iOS yang belum standalone — lihat `05b-UI-SPEC.md` §10.

## 6. Yang TIDAK dipakai (supaya agent tidak salah pilih)

- ❌ Raw IndexedDB tanpa sync layer (terlalu manual, rawan bug edge-case)
- ❌ Firebase (project sudah lock ke Supabase/Postgres)
- ❌ Gateway WhatsApp unofficial (Fonnte, Wablas, whatsapp-web.js, Baileys) — risiko ban nomor, hindari untuk notifikasi produksi
- ❌ Custom component library dari nol — semua UI dari shadcn/ui
- ❌ Payment gateway terintegrasi ke EDC (dicatat manual dulu, di luar scope awal)
