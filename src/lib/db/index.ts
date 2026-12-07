// ============================================================
// Lapisan akses data SQLite (server-side), Kataloji CRM
// ============================================================
// Menggantikan PostgREST (Supabase) untuk DATA BISNIS: pelanggan,
// transaksi, ledger poin, menu, promo, pengaturan, kampanye.
//
// AUTENTIKASI & PERAN TETAP SUPABASE AUTH. Helper ini TIDAK
// menyentuh user/sesi/role. Cek sesi tetap lewat
// src/lib/supabase/server.ts dan src/lib/supabase/izin-admin.ts.
//
// KENAPA FILE LOKAL
// better-sqlite3 membuka berkas SQLite langsung dari Node. Ini cocok
// untuk mode lokal / VPS. Untuk deploy serverless yang butuh data
// persist antar request, berkas ini harus dipindahkan ke Cloudflare D1
// atau basis data eksternal (lihat catatan arsitektur di laporan).
//
// ATURAN WAJIB
//  - foreign_keys selalu ON (skema memakai FOREIGN KEY eksplisit).
//  - Semua tulis ledger poin lewat modul poin-sqlite agar aturan FIFO
//    + penjaga saldo minus konsisten dengan trigger di d1/penjaga.py.
// ============================================================

import path from "node:path";
import fs from "node:fs";
import Database from "better-sqlite3";

/**
 * Lokasi berkas database.
 * Bisa dioverride lewat env DB_PATH, default ke d1/kataloji.db
 * di akar repo. Path diselesaikan relatif ke akar proyek (proses.cwd),
 * bukan relatif ke berkas ini, supaya perilaku build/runtime Next.js
 * tetap deterministik.
 */
function resolveDbPath(): string {
  const fromEnv = process.env.DB_PATH?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.resolve(process.cwd(), "d1", "kataloji.db");
}

// Satu koneksi dipakai ulang selama proses hidup. better-sqlite3
// adalah driver sinkron berbasis soket internal, bukan connection
// pool, jadi satu instance sudah aman dan cepat untuk satu proses.
// `globalThis` dipakai agar hot-reload dev tidak membuka banyak koneksi.
declare global {
  // eslint-disable-next-line no-var
  var __katalojiDb: Database.Database | undefined;
}

function bukaKoneksi(): Database.Database {
  const berkas = resolveDbPath();
  if (!fs.existsSync(berkas)) {
    throw new Error(
      `Basis data SQLite tidak ditemukan di ${berkas}. ` +
        `Jalankan "python d1/init_db.py" lalu "python d1/import_baseline.py".`,
    );
  }
  const db = new Database(berkas);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  return db;
}

export function getDb(): Database.Database {
  if (!globalThis.__katalojiDb) {
    globalThis.__katalojiDb = bukaKoneksi();
  }
  return globalThis.__katalojiDb;
}

/** Tipe baris pelanggan sesuai skema d1/schema.sql. */
export interface BarisPelanggan {
  id_pelanggan: string;
  nama: string;
  nomor_whatsapp: string;
  tanggal_lahir: string | null;
  jenis_kelamin: string | null;
  email: string | null;
  alamat: string | null;
  catatan: string | null;
  kode_majoo: string | null;
  diarsipkan_pada: string | null;
  diarsipkan_oleh: string | null;
  alasan_arsip: string | null;
  dibuat_pada: string;
  diubah_pada: string;
}

/**
 * Saldo poin pelanggan dari view saldo_pelanggan.
 * saldo_poin = SUM(jumlah_poin) akuntansi historis.
 * poin_tersedia = SUM(sisa_poin) batch earn yang belum kedaluwarsa.
 */
export interface SaldoPoin {
  saldo_poin: number;
  poin_tersedia: number;
  kedaluwarsa_terdekat: string | null;
}

/**
 * Ambil saldo poin satu pelanggan dari view saldo_pelanggan.
 * Mengembalikan null bila pelanggan tidak ditemukan.
 * Padanan fungsi saldo_poin() di Supabase.
 */
export function bacaSaldoPoin(idPelanggan: string): SaldoPoin | null {
  const row = getDb()
    .prepare(
      `SELECT saldo_poin, poin_tersedia, kedaluwarsa_terdekat
       FROM saldo_pelanggan WHERE id_pelanggan = ?`,
    )
    .get(idPelanggan) as
    | { saldo_poin: number; poin_tersedia: number; kedaluwarsa_terdekat: string | null }
    | undefined;
  if (!row) return null;
  return {
    saldo_poin: Number(row.saldo_poin) || 0,
    poin_tersedia: Number(row.poin_tersedia) || 0,
    kedaluwarsa_terdekat: row.kedaluwarsa_terdekat ?? null,
  };
}

/**
 * Membuat ID berurutan (PLG-0001, TRX-0001, dst) secara atomik
 * memakai tabel penomoran. RETURNING didukung SQLite 3.35+.
 * Dipakai semua pembuatan baris baru agar PK konsisten.
 */
export function nomorBerikutnya(kunci: string, awalan: string, lebar = 4): string {
  const db = getDb();
  const row = db
    .prepare(
      `UPDATE penomoran SET nomor_terakhir = nomor_terakhir + 1
       WHERE kunci = ? RETURNING nomor_terakhir`,
    )
    .get(kunci) as { nomor_terakhir: number } | undefined;
  if (!row) {
    throw new Error(`Kunci penomoran "${kunci}" tidak terdaftar di skema.`);
  }
  return `${awalan}-${String(row.nomor_terakhir).padStart(lebar, "0")}`;
}

/** Timestamp UTC ISO-8601 dengan milidetik, bentuk yang skema pakai. */
export function waktuSekarang(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Tanggal hari ini YYYY-MM-DD (zona UTC, sesuai aturan kedaluwarsa). */
export function tanggalHariIni(): string {
  return new Date().toISOString().slice(0, 10);
}
