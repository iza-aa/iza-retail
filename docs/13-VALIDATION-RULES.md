# Validation Rules

> Constraint per field, dikonsolidasi dari skema & business rules. Validasi harus ada di **dua lapis**: client (UX cepat, feedback langsung) dan server/database (integritas, karena data bisa masuk dari jalur offline sync). Jangan andalkan validasi client saja.

## Produk (`products`)
| Field | Aturan |
|---|---|
| sku | Wajib, unik, tidak boleh spasi/karakter aneh (alfanumerik + dash) |
| name | Wajib, non-kosong |
| category | Wajib |
| barcode_manufacturer | Wajib, unik (untuk lookup POS), numerik (format EAN umumnya 8–13 digit) |
| price | Wajib, > 0, numeric 2 desimal |
| weight_grams | Wajib, integer > 0 |
| bpom_number | Wajib, non-kosong |
| bpom_expiry_date | Wajib, format tanggal valid; peringatkan jika sudah lewat saat input |

## Toko/Gudang (`branches`/`warehouses`)
| Field | Aturan |
|---|---|
| name | Wajib, non-kosong |
| address | Opsional (nullable — lihat `08` #2) |
| phone | Opsional, format nomor telepon jika diisi |

## User (`users`)
| Field | Aturan |
|---|---|
| name | Wajib |
| phone | Wajib jika role menerima notifikasi WA (owner/kepala gudang/kepala cabang); format nomor Indonesia |
| role | Wajib, salah satu enum: owner/kepala_gudang/staf_gudang/kepala_cabang/kasir |
| branch_id | **Wajib** jika role ∈ {kepala_cabang, kasir}; harus NULL untuk role lain |
| warehouse_id | **Wajib** jika role ∈ {kepala_gudang, staf_gudang}; harus NULL untuk role lain |

> Enforce kombinasi role↔lokasi via check constraint di database, bukan cuma di form.

## Goods Receipt / Batch
| Field | Aturan |
|---|---|
| carton_count | Integer > 0 |
| packs_per_carton | Integer > 0 |
| expiry_date | Wajib, tanggal valid, **harus > tanggal hari ini** (tolak barang yang sudah expired saat diterima) |
| purchase_price | Wajib, > 0, numeric 2 desimal — harga beli per pack, dipakai untuk nilai jurnal penerimaan & HPP batch ini |
| received_qty | Dihitung otomatis = carton × packs; harus > 0 |
| batch_code | Digenerate sistem, format `B{YYYYMMDD}-{NNN}`, **unik per `(warehouse_id, batch_code)` — bukan unik global** (lihat `01-DATABASE-SCHEMA.md`) |
| qr_payload | Unik global |

## Penjualan (`sales`/`sale_items`)
| Field | Aturan |
|---|---|
| quantity (per item) | Integer > 0 |
| quantity vs stok | Tidak boleh melebihi stok tersedia di jalur normal online; jalur offline → di-flag discrepancy saat sync (`02` §4), bukan ditolak mentah |
| payment_method | Enum: cash/edc/qris |
| total_amount | = Σ subtotal; harus cocok dengan penjumlahan item (validasi server) |
| unit_price | Snapshot harga saat transaksi (bukan referensi live) |
| local_id | Wajib untuk transaksi dari client (dedup) |

## Transfer (`transfers`)
| Field | Aturan |
|---|---|
| requested_qty | Integer > 0, tidak melebihi stok lokasi asal (dicek ulang saat approve, bukan cuma saat submit) |
| from_location / to_location | Tidak boleh sama (tidak transfer ke lokasi sendiri) |
| status | Enum: pending_approval/approved/rejected/completed |

## Stock Movement (`stock_movements`)
| Field | Aturan |
|---|---|
| quantity | Integer > 0, tidak melebihi stok batch di lokasi asal saat row di-insert |
| type | Enum: receipt/transfer/sale/write_off/adjustment |
| Hanya boleh di-insert oleh server (Edge Function) | Client tidak pernah insert langsung — lihat `09-POWERSYNC-CONFIG.md` |

## Write-off (`write_offs`)
| Field | Aturan |
|---|---|
| quantity | Integer > 0, tidak melebihi stok batch di lokasi |
| reason | Enum: expired/damaged/other |
| estimated_loss_value | Dihitung otomatis = qty × `batches.purchase_price` (cost, bukan harga jual — lihat `02-BUSINESS-RULES.md` §2); read-only |
| location | Harus lokasi tempat user bertugas (RLS) |

## Jurnal (`journal_entries`/`journal_lines`)
| Aturan |
|---|
| Total debit = total credit per entry (trigger `check_journal_balance` — **wajib di DB**) |
| debit & credit ≥ 0, tidak boleh keduanya > 0 dalam satu baris (satu baris: debit ATAU credit) |
| account_code harus ada di `chart_of_accounts` (FK) |
| Hanya boleh di-insert lewat Edge Function, bukan client langsung |

## App Settings (`app_settings`)
| Aturan |
|---|
| Nilai threshold numerik ≥ 0 jika diisi |
| `write_off_escalation_threshold` boleh NULL (belum ditentukan owner) |
| Hanya owner yang boleh ubah (RLS) |

## Aturan Umum
- Semua nominal uang: `numeric(12,2)`, non-negatif kecuali akun kontra (yang tetap disimpan sebagai debit/credit positif di baris berbeda).
- Semua qty: integer, non-negatif.
- Semua tanggal: validasi format & rentang wajar (mis. expiry tidak boleh di masa lalu saat penerimaan).
- Field enum: enforce via check constraint di database, bukan cuma dropdown di UI.
