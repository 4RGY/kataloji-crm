-- ============================================================
-- KATALOJI CRM — SKEMA D1 (SQLite)
-- Rebuild total dari 23 file SQL Supabase lama. Bukan ALTER.
--
-- PRINSIP
--   1. Nama kolom eksplisit: id_pelanggan, id_transaksi, dst.
--   2. Relasi ditulis eksplisit lewat FOREIGN KEY, bukan konvensi nama.
--   3. Satu sumber kebenaran per fakta. Tidak ada kolom cache yang bisa drift.
--   4. Uang disimpan sebagai INTEGER rupiah bulat. Tidak ada float.
--   5. Waktu disimpan TEXT ISO-8601 UTC. Urut lexicographic = urut waktu.
--
-- YANG DIBUANG dari skema lama (beserta alasannya)
--   aturan_poin      -> duplikat kolom pengaturan.poin_per_rupiah
--   kas_kecil        -> tidak pernah ada di DB produksi (HTTP 404), modul mati
--   transaksi_item   -> 0 baris, isinya sudah ada di transaksi.items (JSON)
--   point_ledger     -> diganti ledger_poin (10 kolom jadi 8, signed amount)
--   pelanggan.poin   -> kolom cache. Saldo sekarang SUM(ledger_poin.jumlah_poin)
--   dicatat_oleh_nama-> TETAP ADA, dinamai nama_pencatat (snapshot audit)
--
-- CATATAN SQLite
--   - Tidak ada boolean. Pakai INTEGER 0/1 + CHECK.
--   - Tidak ada timestamptz. Pakai TEXT ISO-8601.
--   - Foreign key TIDAK aktif by default. WAJIB: PRAGMA foreign_keys = ON
-- ============================================================

PRAGMA foreign_keys = ON;

-- ---------- 1. PENGGUNA (staf internal) ----------
-- Menggantikan public.profile + auth.users Supabase.
-- Dulu user hidup di schema auth dan profile hanya menyimpan nama+role,
-- sehingga satu orang tersebar di dua tempat. Sekarang satu tabel.
CREATE TABLE IF NOT EXISTS pengguna (
  id_pengguna       TEXT PRIMARY KEY,                    -- PGN-001
  nama              TEXT NOT NULL,
  -- NULL diizinkan: data profile produksi lama belum punya email.
  -- Diisi saat aktivasi akun lewat better-auth. UNIQUE tetap berlaku
  -- untuk nilai yang tidak NULL (SQLite mengizinkan banyak NULL di UNIQUE).
  email             TEXT UNIQUE,
  kata_sandi_hash   TEXT,                                -- NULL = belum bisa login
  peran             TEXT NOT NULL DEFAULT 'kasir'
                    CHECK (peran IN ('admin','manager','kasir')),
  aktif             INTEGER NOT NULL DEFAULT 1
                    CHECK (aktif IN (0,1)),
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  diubah_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_pengguna_peran ON pengguna (peran);

-- ---------- 2. SESI (better-auth) ----------
-- Relasi: pengguna 1 : N sesi  (satu orang boleh login di beberapa perangkat)
CREATE TABLE IF NOT EXISTS sesi (
  id_sesi           TEXT PRIMARY KEY,
  id_pengguna       TEXT NOT NULL
                    REFERENCES pengguna (id_pengguna) ON DELETE CASCADE,
  token             TEXT NOT NULL UNIQUE,
  kedaluwarsa_pada  TEXT NOT NULL,
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  alamat_ip         TEXT,
  agen_pengguna     TEXT
);

CREATE INDEX IF NOT EXISTS idx_sesi_pengguna ON sesi (id_pengguna);
CREATE INDEX IF NOT EXISTS idx_sesi_kedaluwarsa ON sesi (kedaluwarsa_pada);

-- ---------- 3. PELANGGAN ----------
-- Tidak ada kolom `poin`. Saldo dihitung dari ledger_poin.
-- Alasan: kolom cache bisa berbeda dari riwayat tanpa ketahuan.
-- Saat migrasi diverifikasi: cache lama = SUM ledger (3 = 3, nol drift),
-- jadi pembuangan kolom ini tidak menghilangkan satu poin pun.
CREATE TABLE IF NOT EXISTS pelanggan (
  id_pelanggan      TEXT PRIMARY KEY,                    -- PLG-0001
  nama              TEXT NOT NULL,
  -- Nomor WhatsApp WAJIB diawali kode negara 62 (Indonesia) dan hanya angka.
  -- Panjang diizinkan 11-15 total (62 + 9 s.d. 13 digit) mengikuti aturan
  -- validasiPelanggan (src/lib/pelanggan-tampilan.ts) dan constraint live
  -- Supabase (pelanggan_whatsapp_isi, 11..15 angka, berawalan 62).
  -- NOT GLOB '*[^0-9]*' memastikan tidak ada satu pun karakter non-digit.
  nomor_whatsapp    TEXT NOT NULL
                    CHECK (nomor_whatsapp GLOB '62[0-9]*'
                           AND nomor_whatsapp NOT GLOB '*[^0-9]*'
                           AND length(nomor_whatsapp) BETWEEN 11 AND 15),
  tanggal_lahir     TEXT,                                -- YYYY-MM-DD
  jenis_kelamin     TEXT CHECK (jenis_kelamin IN ('L','P') OR jenis_kelamin IS NULL),
  email             TEXT,
  alamat            TEXT,
  catatan           TEXT,
  kode_majoo        TEXT,                                -- pemetaan ke POS majoo
  diarsipkan_pada   TEXT,                                -- NULL = pelanggan aktif
  diarsipkan_oleh   TEXT REFERENCES pengguna (id_pengguna) ON DELETE SET NULL,
  alasan_arsip      TEXT,
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  diubah_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),

  -- Satu nomor WhatsApp = satu pelanggan. Tanpa ini, CRM bisa membuat dua
  -- akun untuk satu orang hanya karena salah ketik, dan riwayatnya
  -- terbelah dua. Dipakai untuk lookup pelanggan setiap transaksi POS.
  UNIQUE (nomor_whatsapp)
);

CREATE INDEX IF NOT EXISTS idx_pelanggan_nama     ON pelanggan (nama);
CREATE INDEX IF NOT EXISTS idx_pelanggan_wa       ON pelanggan (nomor_whatsapp);
CREATE INDEX IF NOT EXISTS idx_pelanggan_aktif    ON pelanggan (diarsipkan_pada);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pelanggan_majoo
  ON pelanggan (kode_majoo) WHERE kode_majoo IS NOT NULL;

-- ---------- 4. MENU KATEGORI ----------
-- Relasi: menu_kategori 1 : N menu
CREATE TABLE IF NOT EXISTS menu_kategori (
  id_kategori       TEXT PRIMARY KEY,                    -- KTG-001
  nama              TEXT NOT NULL,
  urutan            INTEGER NOT NULL DEFAULT 0,
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- 5. MENU (katalog produk) ----------
CREATE TABLE IF NOT EXISTS menu (
  id_menu           TEXT PRIMARY KEY,                    -- MNU-0001
  nama              TEXT NOT NULL,
  harga             INTEGER NOT NULL CHECK (harga >= 0),
  gambar_url        TEXT,
  id_kategori       TEXT REFERENCES menu_kategori (id_kategori) ON DELETE SET NULL,
  aktif             INTEGER NOT NULL DEFAULT 1 CHECK (aktif IN (0,1)),
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  diubah_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_menu_kategori ON menu (id_kategori);
CREATE INDEX IF NOT EXISTS idx_menu_aktif    ON menu (aktif);

-- ---------- 6. PROMO ----------
-- Tabel mandiri. Tidak dipakai modul POS/CRM repo ini (dikelola di POS
-- Kataloji sendiri). Tetap disimpan karena transaksi punya id_promo.
CREATE TABLE IF NOT EXISTS promo (
  id_promo          TEXT PRIMARY KEY,                    -- PRM-0001
  nama              TEXT NOT NULL,
  tipe              TEXT NOT NULL
                    CHECK (tipe IN ('diskon_persen','diskon_tetap','bundle')),
  nilai             INTEGER NOT NULL CHECK (nilai >= 0),
  syarat_min        INTEGER NOT NULL DEFAULT 0 CHECK (syarat_min >= 0),
  aktif             INTEGER NOT NULL DEFAULT 1 CHECK (aktif IN (0,1)),
  berlaku_mulai     TEXT,
  berlaku_sampai    TEXT,
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- 7. TRANSAKSI (nota) ----------
-- DUA kolom identitas, peran berbeda (keputusan eksplisit):
--   id_transaksi : primary key internal, TRX-0001, dipakai semua FK
--   no_nota      : nomor struk untuk manusia, KTL/YYMMDD/NNNN, urut per hari
-- Kenapa tidak satu saja: no_nota butuh counter yang reset tiap hari,
-- sedangkan FK butuh kunci stabil. Dipaksa jadi satu, salah satunya rusak.
--
-- poin_dipakai / poin_didapat SENGAJA DIHAPUS dari sini.
-- Keduanya turunan dari ledger_poin: SUM(-jumlah_poin WHERE jenis='tukar')
-- per transaksi. Menyimpannya di dua tempat = dua angka yang bisa berbeda.
CREATE TABLE IF NOT EXISTS transaksi (
  id_transaksi      TEXT PRIMARY KEY,                    -- TRX-0001
  no_nota           TEXT UNIQUE,                         -- KTL/261106/0001
  id_pelanggan      TEXT REFERENCES pelanggan (id_pelanggan) ON DELETE SET NULL,
  subtotal          INTEGER NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  diskon            INTEGER NOT NULL DEFAULT 0 CHECK (diskon >= 0),
  ppn               INTEGER NOT NULL DEFAULT 0 CHECK (ppn >= 0),
  biaya_layanan     INTEGER NOT NULL DEFAULT 0 CHECK (biaya_layanan >= 0),
  -- potongan_poin = nilai rupiah dari poin yang ditukar di nota ini.
  -- WAJIB ADA: struk pelanggan mencetak baris "Potongan Poin"
  -- (dialog-struk.tsx line 128). Menghapusnya = struk kehilangan baris
  -- dan pelanggan tidak bisa memverifikasi poinnya terpakai.
  -- Bukan duplikat poin_dipakai: poin_dipakai = jumlah POIN, ini = RUPIAH.
  potongan_poin     INTEGER NOT NULL DEFAULT 0 CHECK (potongan_poin >= 0),
  total             INTEGER NOT NULL CHECK (total >= 0),
  jumlah_bayar      INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_bayar >= 0),
  kembalian         INTEGER NOT NULL DEFAULT 0 CHECK (kembalian >= 0),
  metode_bayar      TEXT NOT NULL DEFAULT 'tunai',
  items             TEXT NOT NULL DEFAULT '[]',          -- JSON array
  id_promo          TEXT REFERENCES promo (id_promo) ON DELETE SET NULL,
  sumber            TEXT NOT NULL DEFAULT 'crm_pos',     -- asal data
  external_ref      TEXT,                                -- KITAPOS/029486
  status_pencocokan TEXT NOT NULL DEFAULT 'terhubung'
                    -- Gabungan kosakata Supabase (terhubung/menunggu_pencocokan/anonim)
                    -- dan nilai lama SQLite (belum/diabaikan). 'menunggu_pencocokan'
                    -- wajib ada: impor Majoo menulis status itu dan halaman
                    -- Pencocokan menyaring dengan nilai yang sama. Lihat
                    -- d1/migrasi-status-pencocokan.sql untuk DB yang sudah ada.
                    CHECK (status_pencocokan IN ('terhubung','menunggu_pencocokan','anonim','belum','diabaikan')),
  nama_pelanggan_majoo TEXT,
  kode_pelanggan_majoo TEXT,
  tanggal_majoo     TEXT,
  id_pencatat       TEXT REFERENCES pengguna (id_pengguna) ON DELETE SET NULL,
  nama_pencatat     TEXT,                                -- snapshot audit, jangan diubah
  dicatat_pada      TEXT,
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),

  -- ---------- PENJAGA ARITMETIKA NOTA ----------
  -- Rumus nota dari aplikasi (transaksi/page.tsx line 234):
  --   total = subtotal - diskon + ppn + biaya_layanan - potongan_poin
  -- Ditegakkan di sini supaya total yang tidak seimbang tidak bisa masuk
  -- diam-diam. Diuji: 21 dari 21 nota produksi lolos rumus ini.
  -- WAJIB ditulis sebagai (total + diskon + potongan_poin)
  --   = (subtotal + ppn + biaya_layanan)
  -- karena versi kurung ini bebas dari masalah tanda pada kolom 0.
  CHECK (total + diskon + potongan_poin = subtotal + ppn + biaya_layanan)
  -- TIDAK ADA CHECK jumlah_bayar >= total. Alasannya bukan malas:
  -- 21 dari 21 nota produksi punya jumlah_bayar = 0 padahal total 32rb-100rb.
  -- Nota diimpor dari Majoo dan nilai bayarnya tidak ikut terekspor, jadi
  -- kolom ini tidak bisa dipercaya sebagai penanda lunas. Kalau CHECK dipasang,
  -- seluruh riwayat produksi ditolak. Status lunas harus dibaca dari modul POS
  -- Kataloji, bukan dari angka ini.
);

CREATE INDEX IF NOT EXISTS idx_transaksi_pelanggan  ON transaksi (id_pelanggan);
CREATE INDEX IF NOT EXISTS idx_transaksi_dibuat     ON transaksi (dibuat_pada DESC);
CREATE INDEX IF NOT EXISTS idx_transaksi_pencatat   ON transaksi (id_pencatat, dicatat_pada DESC);
CREATE INDEX IF NOT EXISTS idx_transaksi_status     ON transaksi (status_pencocokan);
-- Menutup urutan nota per pelanggan: WHERE id_pelanggan = ? ORDER BY dibuat_pada DESC
-- (riwayat transaksi di halaman pelanggan). Tanpa ini SQLite pakai TEMP B-TREE.
CREATE INDEX IF NOT EXISTS idx_transaksi_pelanggan_waktu
  ON transaksi (id_pelanggan, dibuat_pada DESC);

-- ---------- 8. LEDGER POIN ----------
-- Penyederhanaan dari point_ledger (10 kolom) menjadi 8.
--
-- point_ledger lama memakai DUA kolom untuk satu peristiwa:
--     poin_masuk=2, poin_keluar=0   (terbit)
--     poin_masuk=0, poin_keluar=5   (tukar)
-- Sekarang satu kolom bertanda `jumlah_poin`: +2 terbit, -5 tukar.
--
-- KONSEKUENSI PENTING (jangan tertukar):
--   jumlah_poin  = nilai mutasi, TIDAK PERNAH diubah setelah ditulis
--   sisa_poin    = sisa batch terbit untuk pelacakan FIFO, BOLEH berkurang
-- Saldo pelanggan = SUM(jumlah_poin). BUKAN SUM(sisa_poin).
-- Kalau saldo dihitung dari sisa_poin, poin yang sudah ditukar terhitung dua
-- kali karena baris tukar juga mengurangi sisa_poin batch asalnya.
--
-- `sisa_poin` hanya bermakna untuk jenis='masuk'. Baris tukar/hangus = 0.
CREATE TABLE IF NOT EXISTS ledger_poin (
  id_ledger         TEXT PRIMARY KEY,                    -- LDG-0001
  id_pelanggan      TEXT NOT NULL
                    REFERENCES pelanggan (id_pelanggan) ON DELETE CASCADE,
  id_transaksi      TEXT REFERENCES transaksi (id_transaksi) ON DELETE SET NULL,
  jenis             TEXT NOT NULL
                    CHECK (jenis IN ('masuk','tukar','hangus')),
  jumlah_poin       INTEGER NOT NULL CHECK (jumlah_poin <> 0),
  sisa_poin         INTEGER NOT NULL DEFAULT 0 CHECK (sisa_poin >= 0),
  kedaluwarsa_pada  TEXT,                                -- hanya untuk jenis='masuk'
  keterangan        TEXT,
  dibuat_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),

  -- Aturan tanda: terbit selalu positif, konsumsi selalu negatif.
  CHECK (jenis <> 'masuk' OR jumlah_poin > 0),
  CHECK (jenis =  'masuk' OR jumlah_poin < 0),
  -- Batch terbit wajib punya tanggal kedaluwarsa supaya sapu-poin bisa jalan.
  CHECK (jenis <> 'masuk' OR kedaluwarsa_pada IS NOT NULL),
  -- Hanya batch terbit yang boleh menyimpan sisa.
  CHECK (jenis =  'masuk' OR sisa_poin = 0)
);

CREATE INDEX IF NOT EXISTS idx_ledger_pelanggan ON ledger_poin (id_pelanggan);
CREATE INDEX IF NOT EXISTS idx_ledger_transaksi ON ledger_poin (id_transaksi);
CREATE INDEX IF NOT EXISTS idx_ledger_fifo
  ON ledger_poin (id_pelanggan, kedaluwarsa_pada)
  WHERE jenis = 'masuk' AND sisa_poin > 0;
CREATE INDEX IF NOT EXISTS idx_ledger_kedaluwarsa
  ON ledger_poin (kedaluwarsa_pada)
  WHERE jenis = 'masuk' AND sisa_poin > 0;

-- ---------- 8b. PENJAGA SALDO MINUS & APPEND-ONLY ----------
-- Definisi trigger TIDAK ditulis di file ini. Badan trigger mengandung
-- titik koma, sehingga memecah SQL berdasar ';' (dipakai script import)
-- merusak sintaks. Satu sumber definisi disimpan di d1/penjaga.py, dipasang
-- oleh init_db.py saat database dibuat.
--
-- Tiga penjaga yang dipasang:
--   cegah_saldo_minus           : mencegah saldo poin pelanggan jadi minus
--   ledger_tidak_boleh_diubah   : ledger bersifat append-only
--   ledger_tidak_boleh_dihapus  : idem
--
-- KENAPA PAKAI TRIGGER, BUKAN CHECK
-- CHECK hanya bisa memeriksa satu baris yang sedang ditulis. Satu baris
-- tukar -50 secara mandiri sah (negatif, jenis tukar), jadi CHECK meloloskannya.
-- Yang harus diperiksa adalah AKUMULASI saldo seluruh baris pelanggan itu,
-- dan itu hanya bisa dilakukan trigger. Di Supabase hal ini dijaga oleh fungsi
-- SECURITY DEFINER tukar_poin(); di SQLite dijaga trigger ini.
--
-- Diuji: saldo 5, tukar -50 -> ditolak. Tukar -3 -> diterima.

-- ---------- 9. PENGATURAN ----------
-- Menggabungkan settings + aturan_poin. Satu sumber aturan.
-- Nilai disimpan TEXT, di-cast oleh aplikasi. Alasan: isinya campur
-- angka dan teks (struk_nama, struk_wifi_pass).
CREATE TABLE IF NOT EXISTS pengaturan (
  kunci             TEXT PRIMARY KEY,
  nilai             TEXT NOT NULL,
  keterangan        TEXT,
  diubah_pada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- 10. KAMPANYE KIRIM (log blast WhatsApp) ----------
-- Relasi: pelanggan 1 : N kampanye_kirim
--         pengguna  1 : N kampanye_kirim
CREATE TABLE IF NOT EXISTS kampanye_kirim (
  id_kampanye       TEXT PRIMARY KEY,                    -- KMP-0001
  id_pelanggan      TEXT NOT NULL
                    REFERENCES pelanggan (id_pelanggan) ON DELETE CASCADE,
  segmen            TEXT NOT NULL
                    CHECK (segmen IN ('ultah','baru','pasif','manual')),
  pesan             TEXT NOT NULL,
  id_pengirim       TEXT REFERENCES pengguna (id_pengguna) ON DELETE SET NULL,
  nama_pengirim     TEXT,                                -- snapshot audit
  dikirim_pada      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_kampanye_pelanggan ON kampanye_kirim (id_pelanggan);
CREATE INDEX IF NOT EXISTS idx_kampanye_segmen    ON kampanye_kirim (segmen, dikirim_pada DESC);

-- ---------- 11. PENOMORAN (generator ID berurutan) ----------
-- Bukan tabel bisnis. Dipakai untuk membuat PLG-0001, TRX-0001, dst
-- secara atomik. Cara ambil nomor (dalam satu batch() D1):
--   UPDATE penomoran SET nomor_terakhir = nomor_terakhir + 1
--    WHERE kunci = ? RETURNING nomor_terakhir;
CREATE TABLE IF NOT EXISTS penomoran (
  kunci             TEXT PRIMARY KEY,
  nomor_terakhir    INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO penomoran (kunci, nomor_terakhir) VALUES
  ('pelanggan', 0),
  ('transaksi', 0),
  ('ledger',    0),
  ('pengguna',  0),
  ('menu',      0),
  ('kategori',  0),
  ('promo',     0),
  ('kampanye',  0);

-- ============================================================
-- VIEW
-- ============================================================

-- ---------- VIEW: SALDO POIN ----------
-- DUA angka berbeda, jangan tertukar:
--
--   saldo_poin     = SUM(jumlah_poin)  -> akuntansi historis.
--                    Dihitung dari mutasi, bukan dari sisa. Ini yang cocok
--                    untuk laporan: total terbit dikurangi total terpakai.
--
--   poin_tersedia  = SUM(sisa_poin) batch earn yang BELUM lewat tanggal
--                    kedaluwarsa -> inilah angka yang boleh ditukar hari ini.
--                    Meniru saldo_poin() Supabase (ledger-poin.sql line 74-86)
--                    yang memfilter `kedaluwarsa_pada > current_date`.
--
-- KENAPA HARUS DIFILTER TANGGAL
-- Scheduler sapu-poin bisa telat jalan (Cron Triggers tidak selalu tepat).
-- Tanpa filter, batch yang sudah hangus tapi belum disapu tetap terhitung
-- tersedia, dan pelanggan bisa menukar poin yang seharusnya sudah hilang.
-- Diuji: batch 100 poin kedaluwarsa 2020 -> poin_tersedia harus 0, bukan 100.
--
-- `poin_aktif` dipertahankan sebagai alias poin_tersedia supaya kode lama
-- yang sudah memakai nama itu tidak pecah.
DROP VIEW IF EXISTS saldo_pelanggan;
CREATE VIEW saldo_pelanggan AS
SELECT
  p.id_pelanggan,
  p.nama,
  p.nomor_whatsapp,
  p.diarsipkan_pada,
  COALESCE(SUM(l.jumlah_poin), 0)                        AS saldo_poin,
  COALESCE(SUM(CASE WHEN l.jenis = 'masuk'
                     AND l.sisa_poin > 0
                     AND l.kedaluwarsa_pada > date('now')
                    THEN l.sisa_poin ELSE 0 END), 0)     AS poin_tersedia,
  COALESCE(SUM(CASE WHEN l.jenis = 'masuk'
                     AND l.sisa_poin > 0
                     AND l.kedaluwarsa_pada > date('now')
                    THEN l.sisa_poin ELSE 0 END), 0)     AS poin_aktif,
  MIN(CASE WHEN l.jenis = 'masuk' AND l.sisa_poin > 0
            AND l.kedaluwarsa_pada > date('now')
           THEN l.kedaluwarsa_pada END)                  AS kedaluwarsa_terdekat
FROM pelanggan p
LEFT JOIN ledger_poin l ON l.id_pelanggan = p.id_pelanggan
GROUP BY p.id_pelanggan, p.nama, p.nomor_whatsapp, p.diarsipkan_pada;

-- Rekap pencatat: pengganti view rekap_pencatat_transaksi Supabase.
-- Memakai nama_pencatat (snapshot), bukan JOIN nama terkini, supaya
-- riwayat tetap terbaca setelah akun staf dihapus.
DROP VIEW IF EXISTS rekap_pencatat_transaksi;
CREATE VIEW rekap_pencatat_transaksi AS
SELECT
  t.id_pencatat                                          AS id_staf,
  COALESCE(t.nama_pencatat, 'Tanpa jejak')               AS nama,
  COUNT(*)                                               AS jumlah_transaksi,
  COALESCE(SUM(t.total), 0)                              AS total_omzet,
  MAX(t.dicatat_pada)                                    AS terakhir_mencatat
FROM transaksi t
GROUP BY t.id_pencatat, COALESCE(t.nama_pencatat, 'Tanpa jejak');
