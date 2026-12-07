# ERD Gabungan: Supabase (produksi) + SQLite (lokal dev)

Sumber: skema Supabase dari `docs/ERD.md` (12 Okt 2026) dan skema SQLite nyata dari
`d1/schema.sql` + `PRAGMA foreign_key_list` pada `d1/kataloji.db`.
Tanggal pemeriksaan ulang: 7 Des 2026.

Dokumen ini untuk direvisi. Bagian yang belum terverifikasi ditandai eksplisit,
bukan diisi tebakan.

## Dua backend, satu aplikasi

CRM berjalan di atas dua backend data yang dipilih server lewat `DATA_BACKEND`:

| | Supabase | SQLite |
|---|---|---|
| Dipakai | produksi (default) | lokal dev / uji |
| Auth | Supabase Auth | Supabase Auth (tetap) |
| Nama tabel | jamak Inggris (`pelanggan`, `point_ledger`) | campuran (`pelanggan`, `ledger_poin`) |
| Kunci utama | `uuid` | `TEXT` berurut (`PLG-0001`, `TRX-0001`) |

Auth TIDAK diganti. Yang berpindah hanya lapisan data.

## Diagram Supabase (produksi)

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILE : "1 akun = 1 profil"
    AUTH_USERS ||--o{ TRANSAKSI : "mencatat (dicatat_oleh)"
    PROFILE ||--o{ CAMPAIGN_KIRIM : "mengirim"
    PROFILE ||--o{ PELANGGAN : "mengarsipkan"
    PELANGGAN ||--o{ TRANSAKSI : "melakukan"
    PELANGGAN ||--o{ POINT_LEDGER : "memiliki"
    PELANGGAN ||--o{ CAMPAIGN_KIRIM : "menerima"
    TRANSAKSI ||--o{ POINT_LEDGER : "menerbitkan / memakai"

    PROFILE {
        uuid id PK
        text nama
        text role "admin | manager | kasir"
        timestamptz created_at
    }
    PELANGGAN {
        uuid id PK
        text nama
        text whatsapp UK "unik, dinormalisasi"
        date tgl_lahir
        integer poin "turunan dari ledger"
        text kode_majoo
        timestamptz diarsipkan_pada
        text alasan_arsip
        timestamptz created_at
    }
    TRANSAKSI {
        uuid id PK
        uuid pelanggan_id FK "nullable: anonim"
        integer total
        integer diskon
        integer poin_dipakai
        integer poin_didapat
        jsonb items
        text metode_bayar
        text source
        text external_ref UK
        text status_pencocokan
        date tanggal_majoo
        timestamptz created_at
    }
    POINT_LEDGER {
        uuid id PK
        uuid pelanggan_id FK
        uuid transaksi_id FK "nullable"
        text tipe
        integer poin_masuk
        integer poin_keluar
        integer sisa
        date kedaluwarsa_pada
        timestamptz created_at
    }
    CAMPAIGN_KIRIM {
        uuid id PK
        uuid pelanggan_id FK
        text segmen
        text pesan
        uuid dikirim_oleh FK
        timestamptz dikirim_pada
    }
```

## Diagram SQLite (lokal dev)

```mermaid
erDiagram
    PENGGUNA ||--o{ SESI : "punya"
    PENGGUNA ||--o{ TRANSAKSI : "mencatat (id_pencatat)"
    PENGGUNA ||--o{ KAMPANYE_KIRIM : "mengirim (id_pengirim)"
    PENGGUNA ||--o{ PELANGGAN : "mengarsipkan"
    MENU_KATEGORI ||--o{ MENU : "mengelompokkan"
    PELANGGAN ||--o{ TRANSAKSI : "melakukan"
    PELANGGAN ||--o{ LEDGER_POIN : "memiliki"
    PELANGGAN ||--o{ KAMPANYE_KIRIM : "menerima"
    TRANSAKSI ||--o{ LEDGER_POIN : "menerbitkan / memakai"
    PROMO ||--o{ TRANSAKSI : "dipakai"

    PENGGUNA {
        text id_pengguna PK
        text nama
        text peran "admin | manager | kasir"
        text kata_sandi_hash
    }
    PELANGGAN {
        text id_pelanggan PK "PLG-0001"
        text nama
        text nomor_whatsapp UK
        text tanggal_lahir
        text kode_majoo
        text diarsipkan_pada
        text alasan_arsip
        text dibuat_pada
    }
    TRANSAKSI {
        text id_transaksi PK "TRX-0001"
        text no_nota UK "KTL/YYMMDD/NNNN"
        text id_pelanggan FK "nullable"
        integer subtotal
        integer diskon
        integer ppn
        integer biaya_layanan
        integer potongan_poin
        integer total
        text metode_bayar
        text items "JSON, bukan tabel terpisah"
        text sumber
        text external_ref UK
        text status_pencocokan
        text tanggal_majoo
        text id_pencatat FK
        text nama_pencatat
        text dibuat_pada
    }
    LEDGER_POIN {
        text id_ledger PK "LDG-0001"
        text id_pelanggan FK
        text id_transaksi FK "nullable"
        text jenis "masuk | tukar"
        integer jumlah_poin "negatif saat tukar"
        integer sisa_poin
        text kedaluwarsa_pada
        text dibuat_pada
    }
    MENU {
        text id_menu PK
        text nama
        integer harga
        text id_kategori FK
        integer aktif
    }
    MENU_KATEGORI {
        text id_kategori PK
        text nama
        integer urutan
    }
    PROMO {
        text id_promo PK
        text nama
        text tipe
        integer nilai
        integer syarat_min
        integer aktif
    }
    KAMPANYE_KIRIM {
        text id_kampanye PK "KMP-0001"
        text id_pelanggan FK
        text segmen
        text pesan
        text id_pengirim FK
        text dikirim_pada
    }
    SESI {
        text id_sesi PK
        text id_pengguna FK
    }
```

## Perbedaan yang harus diketahui saat merevisi

Ini pemetaan yang dipakai handler API (bukan tebakan):

| Supabase | SQLite | Catatan |
|---|---|---|
| `pelanggan.poin` | view `saldo_pelanggan.saldo_poin` | SQLite tidak menyimpan cache poin |
| `pelanggan.tgl_lahir` | `pelanggan.tanggal_lahir` | nama berbeda |
| `pelanggan.whatsapp` | `pelanggan.nomor_whatsapp` | nama berbeda |
| `transaksi.poin_dipakai` | `transaksi.potongan_poin` | nama berbeda |
| `transaksi.source` | `transaksi.sumber` | nama berbeda |
| `transaksi.created_at` | `transaksi.dibuat_pada` | nama berbeda |
| `transaksi.dicatat_oleh` | `transaksi.id_pencatat` | FK ke pengguna |
| `transaksi_item` (tabel) | `transaksi.items` (JSON) | SQLite tidak punya tabel item |
| `point_ledger.tipe` | `ledger_poin.jenis` | `masuk` / `tukar` |
| `point_ledger.poin_masuk/keluar` | `ledger_poin.jumlah_poin` | negatif = keluar |
| `campaign_kirim` | `kampanye_kirim` | nama tabel berbeda |
| `kas_kecil` | TIDAK ADA | fitur khusus Supabase |
| `profile` | `pengguna` | ditambah `sesi` untuk login sendiri |

## View (bukan tabel)

- Supabase: `rekap_pencatat_transaksi`
- SQLite: `saldo_pelanggan` (saldo poin turunan), `rekap_pencatat_transaksi`

## Yang belum terverifikasi

- Skema Supabase di dokumen ini berasal dari ERD 12 Okt 2026. Setelah perubahan terakhir,
  kolom baru di Supabase (mis. pada `campaign_kirim`) belum diperiksa ulang satu per satu.
- Tipe `text` vs enum pada kolom `role`/`peran`: CHECK constraint ada di SQL,
  tetapi tidak diperiksa satu per satu.
- Trigger dan RPC (mis. `hitung_poin_transaksi`, `arsipkan_pelanggan`, `saldo_poin`)
  tidak digambarkan di ERD karena itu logika, bukan struktur.
