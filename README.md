# Azza Frozen Food — POS & Manajemen Gudang

Sistem POS multi-toko + manajemen gudang untuk retail frozen food, offline-first (Next.js + PowerSync + Supabase).

Spesifikasi lengkap ada di [`docs/`](./docs/README.md) — baca `docs/README.md` dulu.

## Quick Start

```bash
npm install
cp .env.example .env.local   # isi kredensial Supabase & PowerSync
npm run dev
```

Sebelum `npm run dev` bisa dipakai penuh:

1. Buat project Supabase, jalankan migrasi di `supabase/migrations/` lalu `supabase/seed.sql`.
2. Deploy Edge Functions di `supabase/functions/` (`supabase functions deploy`).
3. Setup instance PowerSync, pasang `powersync-sync-rules.yaml`.
4. Isi `.env.local` sesuai `.env.example`.
5. Daftar sebagai owner di `/register`, lalu ikuti Setup Wizard di `/setup`.

Detail lengkap tiap langkah: `docs/README.md`.
