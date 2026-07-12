# Sistem POS & Manajemen Gudang — Azza Frozen Food

Sistem POS multi-toko + manajemen gudang untuk retail frozen food, dengan pembukuan otomatis, pelacakan batch berbasis QR, dan arsitektur offline-first.

## Dokumen Spesifikasi

Baca berurutan sebelum mulai:

| File | Isi |
|---|---|
| `00-PRD.md` | Requirement bisnis & scope |
| `01-DATABASE-SCHEMA.md` | Skema Postgres/Supabase |
| `02-BUSINESS-RULES.md` | Logika jurnal, FEFO, approval, sync conflict |
| `03-ARCHITECTURE.md` | Tech stack, offline strategy, design token, font |
| `04-API-SPEC.md` | Edge Functions, cron, realtime |
| `05-UI-FLOWS.md` | Alur layar per role |
| `05b-UI-SPEC.md` | Layout + komponen shadcn per screen |
| `06-ROLES-PERMISSIONS.md` | RBAC & RLS |
| `07-NOTIFICATIONS.md` | WhatsApp + in-app, template, iOS push |
| `08-OPEN-DECISIONS.md` | **Baca sebelum coding** — item configurable, jangan hardcode |
| `09-POWERSYNC-CONFIG.md` | Sync rules & backend connector |
| `10-FINANCIAL-REPORTS.md` | Perhitungan Neraca & Laba-Rugi |
| `11-ACCEPTANCE-CRITERIA.md` | Kriteria "selesai" per fitur |
| `12-SEED-DATA.md` | Data dummy untuk development |
| `13-VALIDATION-RULES.md` | Constraint per field |

## Tech Stack

- **Frontend:** Next.js (App Router) + shadcn/ui (hanya ini untuk UI, tidak ada custom component)
- **Offline & sync:** PowerSync (local SQLite ↔ Postgres)
- **Backend:** Supabase (Postgres, Auth, RLS, Edge Functions, Storage, Realtime)
- **Scan:** `@zxing/library` atau `html5-qrcode` (kamera browser)
- **Notifikasi:** Meta WhatsApp Cloud API (resmi) + in-app
- **Export:** `exceljs`
- **QR generation:** `qrcode.react` (atau setara)

## Struktur Repo (saran)

```
/
├── app/                      # Next.js App Router
│   ├── (auth)/               # login, register
│   ├── (setup)/              # setup wizard
│   ├── pos/                  # kasir
│   ├── warehouse/            # staf & kepala gudang
│   ├── branch/               # kepala cabang
│   ├── owner/                # dashboard, laporan, kelola user/produk/settings
│   └── api/                  # route handlers jika perlu (selain Edge Functions)
├── components/
│   ├── ui/                   # shadcn components (generated)
│   └── shared/               # QR scanner overlay, offline indicator, dll
├── lib/
│   ├── powersync/            # setup client, schema SQLite, connector
│   ├── supabase/             # client
│   ├── fefo.ts               # (dipanggil server, tapi util bersama)
│   └── utils.ts
├── supabase/
│   ├── migrations/           # SQL skema (dari 01) + RLS (dari 06) + triggers
│   ├── functions/            # Edge Functions (dari 04)
│   └── seed.sql              # seed dev (dari 12)
├── powersync-sync-rules.yaml # dari 09
└── styles/globals.css        # design token (final dari tim; font di-override ke Plus Jakarta Sans, lihat `03-ARCHITECTURE.md` §3)
```

## Setup Langkah demi Langkah

1. **Supabase project** — buat project, catat URL & keys.
2. **Migrasi database** — jalankan SQL dari `01-DATABASE-SCHEMA.md` (tabel), `06-ROLES-PERMISSIONS.md` (RLS policies), trigger `check_journal_balance` & jurnal otomatis (`02` §2). Tambahkan tabel `app_settings` & `business_profile`.
3. **Seed dev data** — jalankan `supabase/seed.sql` dari `12-SEED-DATA.md`.
4. **Edge Functions** — deploy semua function dari `04-API-SPEC.md`.
5. **PowerSync** — setup instance, pasang `powersync-sync-rules.yaml` dari `09`, konfigurasi backend connector ke Supabase.
6. **Next.js** — `npx create-next-app`, install shadcn (`npx shadcn init` lalu `add` komponen sesuai `05b`), copy `globals.css` final, wire font via `next/font` (lihat `03` §3).
7. **WhatsApp Cloud API** — daftar Meta Business, verifikasi, submit template pesan (`07` §3) sebagai kategori *utility*, catat credentials.
8. **Env vars** — isi `.env` (lihat di bawah).
9. **Run** — `npm run dev`.

## Environment Variables

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=            # server-side only, JANGAN expose ke client

# PowerSync
NEXT_PUBLIC_POWERSYNC_URL=
POWERSYNC_PRIVATE_KEY=                # untuk sign token, server-side

# WhatsApp Cloud API (Meta)
WHATSAPP_PHONE_NUMBER_ID=            # id nomor pengirim (nomor terpisah, BUKAN nomor owner)
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_API_VERSION=v21.0           # sesuaikan versi terbaru

# App
NEXT_PUBLIC_APP_URL=
```

> **Keamanan:** `SUPABASE_SERVICE_ROLE_KEY`, `POWERSYNC_PRIVATE_KEY`, dan semua kredensial WhatsApp hanya di server (Edge Functions / server-side). Jangan pernah hardcode atau expose ke client bundle.

## Catatan Penting Sebelum Go-Live

Lihat checklist lengkap di `08-OPEN-DECISIONS.md` §7 — termasuk: alamat toko/gudang, nama usaha resmi, threshold write-off, daftar produk aktual, approval template WhatsApp, aturan retur, dan input saldo awal.
