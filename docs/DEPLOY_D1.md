# Jalur Deploy D1 (Cloudflare Pages)

Status per 7 Des 2026: **belum selesai**. Dokumen ini mencatat apa yang sudah siap,
apa yang menghalangi, dan urutan langkahnya supaya bisa dilanjutkan tanpa menebak.

## Yang sudah siap

- `d1/schema.sql` (389 baris): skema SQLite lengkap dengan tabel, view, dan trigger.
- `wrangler.toml` dengan binding `DB` ke `kataloji-crm`.
- `@cloudflare/next-on-pages` dan `wrangler` sudah ada di `package.json`.
- Seluruh handler SQLite sudah terbukti setara dengan Supabase lewat 9 uji paralel.
- Perintah skema: `npm run d1:schema:lokal` / `npm run d1:schema:remote`.

## Yang menghalangi (nyata, bukan asumsi)

1. **Belum login wrangler.** Butuh kredensial akun Cloudflare pemilik proyek.
   `npx wrangler whoami` di mesin ini menjawab: *You are not authenticated.*
2. **Kode SQLite masih sinkron.** `src/lib/db/index.ts` memakai `better-sqlite3`,
   driver Node native yang tidak berjalan di runtime Cloudflare Workers.
   Ada 73 pemanggilan `.prepare()` di 16 file yang harus menjadi asinkron
   (`await db.prepare(...).bind(...).all()`).

## Masalah paling berisiko: transaksi

D1 **tidak punya transaksi interaktif** (tidak ada `BEGIN`/`COMMIT` manual).
Yang tersedia hanya `batch()`: beberapa statement dikirim sekaligus dan atomik.

Logika poin di `src/lib/db/poin.ts` sekarang bergantung pada `db.transaction()`:

- `tukarPoin()`: baca batch FIFO, lalu update `sisa_poin` per batch, lalu insert baris tukar.
- `hanguskanPoin()`: insert baris hangus lalu nolkan batch asal.
- `nomorBerikutnya()`: `UPDATE ... RETURNING` untuk ID berurut.

Kalau ini dikonversi sembarangan, poin pelanggan bisa terpakai dua kali atau
hilang. Urutan FIFO tidak bisa dihitung di dalam SQL, jadi sebagian keputusan
harus tetap di aplikasi. Solusi yang perlu dirancang dan diuji:

- Opsi A: satu RPC/statement SQL yang melakukan seluruh konsumsi FIFO di sisi D1.
- Opsi B: `batch()` dengan statement yang sudah dihitung lebih dulu, ditambah
  penjaga (trigger) yang menolak saldo minus.

Opsi A lebih aman karena atomik sejak awal. Belum diputuskan.

## Urutan langkah setelah login

```bash
# 1) login (butuh browser, akun pemilik)
npx wrangler login

# 2) buat database, lalu salin database_id ke wrangler.toml
npx wrangler d1 create kataloji-crm

# 3) pasang skema
npm run d1:schema:local   # coba lokal dulu
npm run d1:schema:remote  # setelah lokal lolos

# 4) siapkan adapter D1 (PEKERJAAN KODE, belum dikerjakan)
#    - lapisan db yang memilih better-sqlite3 (Node) atau binding D1 (Workers)
#    - konversi 73 pemanggilan prepare ke bentuk asinkron
#    - rancang ulang transaksi FIFO (lihat bagian di atas)

# 5) bangun dan deploy Pages
npx @cloudflare/next-on-pages
npx wrangler pages deploy .vercel/output/static
```

## Catatan penting

- Produksi CRM saat ini berjalan di Vercel dengan Supabase
  (`https://kataloji-crm-gamma.vercel.app`). Jangan dipindahkan sebelum
  adapter D1 lolos uji yang sama (9 uji paralel + uji tulis poin).
- Auth tetap Supabase Auth. D1 hanya menggantikan lapisan data bisnis.
- `kas_kecil` tidak ada di skema SQLite. Kalau D1 jadi backend produksi,
  fitur itu perlu diputuskan: tabelnya ditambahkan, atau fiturnya dihentikan.
