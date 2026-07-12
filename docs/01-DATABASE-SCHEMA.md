# Database Schema — Postgres (Supabase)

> Semua tabel pakai `uuid` primary key kecuali disebutkan lain. Semua tabel transaksional punya `created_at timestamptz default now()`. RLS (Row Level Security) wajib aktif di semua tabel — lihat catatan RLS di tiap tabel dan detail lengkap di `06-ROLES-PERMISSIONS.md`.

## Diagram Relasi (ringkas)

```
branches ──┐                    warehouses ──┐
           │                                  │
           ├── users (branch_id / warehouse_id, nullable, sesuai role)
           │
products ──┼── batches ── stock (product_id, batch_id, location_type, location_id)
           │
           ├── sales ── sale_items ── stock_movements (type=sale)
           │
           ├── stock_movements (type=receipt/transfer/write_off/adjustment)
           │
           ├── transfers (product_id, from/to location) ── stock_movements (reference_id, bisa >1 batch)
           │
           └── write_offs (product_id, batch_id, location) ── stock_movements (reference_id)

journal_entries ── journal_lines ── chart_of_accounts

notifications (recipient_user_id, related_entity)
```

## Tabel Master

### `branches` (toko)
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| name | text | |
| address | text | nullable — salah satu open item |
| phone | text | |
| is_active | boolean default true | |
| created_at | timestamptz | |

### `warehouses` (gudang)
Struktur sama dengan `branches`.

### `users`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | = `auth.users.id` (Supabase Auth) |
| name | text | |
| phone | text | dipakai juga untuk notifikasi WA |
| role | text | enum via check constraint: `owner`, `kepala_gudang`, `staf_gudang`, `kepala_cabang`, `kasir` |
| branch_id | uuid fk → branches.id | nullable, wajib diisi untuk role `kepala_cabang`/`kasir` |
| warehouse_id | uuid fk → warehouses.id | nullable, wajib diisi untuk role `kepala_gudang`/`staf_gudang` |
| is_active | boolean default true | |

**RLS:** user hanya bisa lihat/edit data user lain dalam scope yang sama (branch/warehouse), kecuali `owner` yang bisa lihat semua.

### `products`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| sku | text unique | kode internal |
| name | text | |
| category | text | |
| barcode_manufacturer | text | dari kemasan pabrik, dipakai di POS |
| unit | text default 'pack' | |
| weight_grams | integer | atribut info, bukan basis harga |
| price | numeric(12,2) | **satu harga untuk semua cabang** |
| bpom_number | text | wajib diisi |
| bpom_expiry_date | date | wajib diisi |
| is_active | boolean default true | |

### `batches`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| product_id | uuid fk → products.id | |
| batch_code | text | human-readable, mis. `B20260712-001`. **Unik per `(received_at_warehouse_id, batch_code)`, BUKAN unik global** — 2 gudang berbeda bisa hasilkan kode sama di hari sama (lihat `02-BUSINESS-RULES.md` §1). Enforce lewat composite unique constraint. |
| qr_payload | text unique | isi lengkap yang di-encode ke QR — lihat `02-BUSINESS-RULES.md` §1 |
| expiry_date | date | |
| received_at_warehouse_id | uuid fk → warehouses.id | lokasi penerimaan awal |
| received_by | uuid fk → users.id | |
| received_qty | integer | jumlah awal saat diterima (per satuan pack, dihitung dari isi karton) |
| purchase_price | numeric(12,2) | **harga beli per pack saat batch ini diterima** — wajib diisi staf gudang saat goods receipt. Dipakai untuk nilai jurnal penerimaan (Debit 1100 Persediaan Gudang) dan HPP saat batch ini terjual/write-off (lihat `02-BUSINESS-RULES.md` §2). Per-batch, bukan per-produk — supaya batch lama yang dibeli harga beda tetap akurat nilainya. |
| created_at | timestamptz | |

### `chart_of_accounts`
| Kolom | Tipe | Catatan |
|---|---|---|
| account_code | text pk | mis. `1000` |
| account_name | text | mis. "Kas" |
| account_type | text | enum: `asset`, `liability`, `equity`, `revenue`, `expense` |

## Tabel Stok & Pergerakan

### `stock`
Saldo stok berjalan per kombinasi produk + batch + lokasi. Ini tabel yang **paling sering dibaca** — index di `(product_id, location_type, location_id)`.

| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| product_id | uuid fk | |
| batch_id | uuid fk | |
| location_type | text | `warehouse` \| `branch` |
| location_id | uuid | fk ke warehouses.id atau branches.id tergantung location_type (tidak bisa FK langsung karena polymorphic — enforce via trigger/check di app layer atau pecah jadi 2 tabel stock_warehouse & stock_branch kalau mau strict FK) |
| quantity | integer | |
| updated_at | timestamptz | |

> **Catatan desain:** kalau tim dev lebih nyaman dengan FK yang strict (disarankan untuk Postgres), pecah `stock` jadi `warehouse_stock` dan `branch_stock` dengan struktur identik. Dokumen ini pakai versi polymorphic untuk ringkas, tapi versi split lebih aman dari sisi integritas data.

### `stock_movements`
Log semua pergerakan stok **yang sudah final/aktual** — audit trail lengkap, dan sumber untuk generate jurnal otomatis. **Tidak ada lifecycle approval di tabel ini** — row baru di-insert setelah event-nya pasti terjadi (langsung untuk `receipt`/`sale`, atau setelah `transfers`/`write_offs` di-approve). Status pending/approve/reject dikelola di tabel sumbernya (`transfers`, `write_offs`), bukan di sini.

| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| type | text | `receipt`, `transfer`, `sale`, `write_off`, `adjustment` |
| product_id | uuid fk | |
| batch_id | uuid fk | satu row = satu batch. Kalau satu `sale_items`/transfer/write-off dipenuhi dari beberapa batch (FEFO split), insert beberapa row `stock_movements` — satu per batch, masing-masing dengan `quantity` porsinya sendiri. |
| reference_type | text | nullable. `sale`, `receipt`, `transfer`, `write_off` — null untuk `adjustment` (satu-satunya type tanpa sumber event terlacak). Sumber event yang memicu pergerakan ini. |
| reference_id | uuid | nullable, fk polymorphic sesuai `reference_type`: `sale`→`sales.id`, `receipt`→`batches.id`, `transfer`→`transfers.id`, `write_off`→`write_offs.id` — supaya movement bisa ditrace balik ke transaksi asalnya (audit trail), dan supaya HPP per batch bisa dihitung dari row ini saat generate jurnal. |
| from_location_type | text | nullable (null untuk `receipt`) |
| from_location_id | uuid | nullable |
| to_location_type | text | nullable (null untuk `sale`/`write_off`) |
| to_location_id | uuid | nullable |
| quantity | integer | |
| performed_by | uuid fk → users.id | |
| notes | text | |
| created_at | timestamptz | |

### `transfers`
Satu row = satu **transfer request** (induk), dari staf submit sampai approve/reject. Bisa dipenuhi dari beberapa batch (FEFO split) — batch-batch itu tercatat di `stock_movements` yang `reference_id`-nya nunjuk balik ke row ini, bukan di tabel ini.

| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| product_id | uuid fk | |
| from_location_type | text | `warehouse` \| `branch` |
| from_location_id | uuid | |
| to_location_type | text | `warehouse` \| `branch` |
| to_location_id | uuid | |
| requested_qty | integer | total qty diminta (bisa dipenuhi dari >1 batch) |
| requested_by | uuid fk → users.id | |
| approved_by | uuid fk → users.id | nullable |
| status | text | `pending_approval`, `approved`, `rejected`, `completed` |
| notes | text | |
| created_at | timestamptz | |
| approved_at | timestamptz | nullable |

### `write_offs`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| product_id | uuid fk | |
| batch_id | uuid fk | |
| location_type | text | `warehouse` \| `branch` |
| location_id | uuid | |
| quantity | integer | |
| reason | text | `expired`, `damaged`, `other` |
| estimated_loss_value | numeric(12,2) | quantity × `batches.purchase_price` (cost, bukan harga jual — lihat `02-BUSINESS-RULES.md` §2), dihitung otomatis |
| reported_by | uuid fk → users.id | |
| approved_by | uuid fk → users.id | nullable |
| status | text | `pending_approval`, `approved`, `rejected` |
| created_at | timestamptz | |
| approved_at | timestamptz | nullable |

## Tabel Penjualan

### `sales`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| local_id | text | id yang digenerate di client saat offline, dipakai untuk dedup saat sync — lihat `02-BUSINESS-RULES.md` §4 |
| branch_id | uuid fk | |
| cashier_id | uuid fk → users.id | |
| payment_method | text | `cash`, `edc`, `qris` |
| total_amount | numeric(12,2) | |
| created_at | timestamptz | waktu transaksi di device (bisa beda dari waktu sync) |
| synced_at | timestamptz | nullable, diisi server saat data masuk |

### `sale_items`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| sale_id | uuid fk | |
| product_id | uuid fk | |
| quantity | integer | |
| unit_price | numeric(12,2) | snapshot harga saat transaksi (bukan referensi live ke products.price) |
| subtotal | numeric(12,2) | |

## Tabel Pembukuan

### `journal_entries`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| entry_date | date | |
| reference_type | text | `sale`, `receipt`, `transfer`, `write_off`, `opening_balance` |
| reference_id | uuid | nullable (null untuk `opening_balance`, gak ada row sumber). Fk polymorphic sesuai `reference_type`: `sale`→`sales.id`, `receipt`→`batches.id`, `transfer`→`transfers.id`, `write_off`→`write_offs.id`. Satu `reference_id` = satu `journal_entry` (nilai HPP di baliknya dijumlah dari semua `stock_movements` yang reference_id-nya sama, lihat `02-BUSINESS-RULES.md` §2). |
| description | text | |
| branch_id | uuid | nullable |
| warehouse_id | uuid | nullable |
| created_at | timestamptz | |

### `journal_lines`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| journal_entry_id | uuid fk | |
| account_code | text fk → chart_of_accounts.account_code | |
| debit | numeric(12,2) default 0 | |
| credit | numeric(12,2) default 0 | |

> **Constraint penting:** total debit harus = total credit per `journal_entry_id`. Enforce lewat trigger Postgres (`check_journal_balance`), bukan cuma validasi di aplikasi — supaya integritas terjaga walau data masuk dari jalur offline sync.

## Tabel Notifikasi

### `notifications`
| Kolom | Tipe | Catatan |
|---|---|---|
| id | uuid pk | |
| type | text | mis. `write_off_approval`, `low_stock`, `expiry_alert` |
| recipient_user_id | uuid fk | |
| channel | text | `whatsapp`, `in_app`, `both` |
| message | text | |
| related_entity_type | text | nullable |
| related_entity_id | uuid | nullable |
| status | text | `pending`, `sent`, `failed`, `read` |
| created_at | timestamptz | |
| sent_at | timestamptz | nullable |

## Seed Data Awal (chart_of_accounts minimum)

```
1000  Kas                    asset
1010  Bank                   asset
1100  Persediaan Gudang      asset
1110  Persediaan Toko        asset
2000  Utang Usaha            liability
3000  Modal Owner            equity
4000  Penjualan              revenue
5000  Harga Pokok Penjualan  expense
5100  Beban Susut/Write-off  expense
```

Detail mapping jurnal per event ada di `02-BUSINESS-RULES.md` §2.
