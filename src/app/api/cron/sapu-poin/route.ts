// ============================================================
// Route API sapu poin harian, Kataloji CRM
// ============================================================
// POST /api/cron/sapu-poin
//
// Menjalankan sapu poin kedaluwarsa: menulis baris 'hangus' ke ledger_poin
// untuk batch earn yang kedaluwarsa_pada sudah lewat, lalu nolkan sisa
// batch asal. Tanpa ini, laporan arus poin (terbit/ditukar/hangus) selalu
// menunjukkan hangus = 0.
//
// CATATAN DESAIN vs Supabase:
// Skema SQLite membuang kolom cache `pelanggan.poin` — saldo SELALU
// dihitung dari ledger (view saldo_pelanggan). Karena itu langkah
// "samakan cache" pada versi Supabase tidak ada padanannya di sini.
// Respons tetap memuat pelanggan_diperiksa dan cache_diperbaiki (kosong)
// agar bentuk kontrak untuk pemanggil cron tidak berubah.
//
// Aman dijalankan berulang: hanguskanPoin() hanya menyentuh batch yang
// kedaluwarsa_pada <= hari ini.
//
// Otorisasi: dua bentuk diterima, keduanya dibandingkan dengan CRON_SECRET
// memakai timing-safe compare (anti timing attack):
//   - `Authorization: Bearer <CRON_SECRET>` -- bentuk bawaan Vercel Cron.
//   - `x-cron-secret: <CRON_SECRET>`        -- untuk pemanggil manual/luar.
// Kalau CRON_SECRET belum diisi / terlalu pendek, route menolak semua
// permintaan (fail closed) supaya tidak jadi endpoint terbuka yang bisa
// menghanguskan poin seluruh pelanggan.
//
// Metode: GET (Vercel Cron) dan POST (manual), logika sama.
// ============================================================

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDb, tanggalHariIni } from "@/lib/db";
import { hanguskanPoin } from "@/lib/db/poin";

/** Bandingkan dua string tanpa membocorkan panjang/isi lewat waktu respons. */
function samaAman(a: string, b: string): boolean {
  const bufA = new Uint8Array(Buffer.from(a, "utf8"));
  const bufB = new Uint8Array(Buffer.from(b, "utf8"));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Ambil secret yang dikirim pemanggil, dari header Bearer atau x-cron-secret. */
function secretDikirim(request: Request): string | null {
  const otorisasi = request.headers.get("authorization");
  if (otorisasi?.toLowerCase().startsWith("bearer ")) {
    return otorisasi.slice(7).trim();
  }
  const langsung = request.headers.get("x-cron-secret");
  return langsung && langsung.length > 0 ? langsung : null;
}

async function jalankanSapu(request: Request) {
  const rahasia = process.env.CRON_SECRET;
  if (!rahasia || rahasia.trim().length < 16) {
    console.error("[sapu poin] CRON_SECRET belum diisi atau terlalu pendek");
    return NextResponse.json(
      { error: "Penyapu poin belum dikonfigurasi di server." },
      { status: 503 },
    );
  }

  const dikirim = secretDikirim(request);
  if (!dikirim || !samaAman(dikirim, rahasia)) {
    return NextResponse.json({ error: "Tidak berwenang." }, { status: 401 });
  }

  const db = getDb();
  const hariIni = tanggalHariIni();

  // ---------- 1. Sapu poin yang sudah kedaluwarsa ----------
  let poinHangus = 0;
  try {
    poinHangus = hanguskanPoin(hariIni).poin_hangus;
  } catch (e) {
    console.error("[sapu poin] hanguskan_poin gagal", e);
    return NextResponse.json({ error: "Gagal menyapu poin kedaluwarsa." }, { status: 500 });
  }

  // ---------- 2. (Tidak ada) Samakan cache pelanggan.poin ----------
  // Skema SQLite membuang kolom cache; saldo dihitung dari ledger. Kita
  // tetap hitung jumlah pelanggan agar kontrak respons tidak berubah.
  const baris = db.prepare(`SELECT COUNT(*) AS n FROM pelanggan`).get() as { n: number };

  return NextResponse.json({
    ok: true,
    tanggal: hariIni,
    poin_hangus: poinHangus,
    pelanggan_diperiksa: Number(baris.n) || 0,
    cache_diperbaiki: [],
    gagal_perbaiki: 0,
  });
}

// Vercel Cron memanggil dengan GET. POST disediakan untuk panggilan manual.
export async function GET(request: Request) {
  return jalankanSapu(request);
}

export async function POST(request: Request) {
  return jalankanSapu(request);
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
