// ============================================================
// Route API sapu poin harian, Kataloji CRM
// ============================================================
// POST /api/cron/sapu-poin
//
// Menjalankan dua tugas pemeliharaan yang selama ini tidak pernah dipanggil
// siapa pun:
//
//   1. hanguskan_poin() -- menulis baris 'expire' ke point_ledger untuk batch
//      earn yang tanggal kedaluwarsanya sudah lewat, lalu menolkan sisanya.
//      Tanpa ini, kolom `sisa` dan tabel ledger tidak pernah mencerminkan
//      kenyataan, sehingga laporan "arus poin" (terbit / ditukar / hangus)
//      selalu menunjukkan hangus = 0.
//
//   2. Menyamakan cache `pelanggan.poin` dengan `saldo_poin()`.
//      Cache ini bisa melenceng karena beberapa jalur penulisan ledger
//      berbeda menyentuh tabel tanpa memperbarui cache. Contoh nyata di
//      produksi: seorang pelanggan punya cache 5 poin sementara ledger sudah
//      nol, sehingga UI menampilkan poin yang tidak bisa ditukar. Ledger
//      adalah sumber kebenaran; cache hanya bayangan.
//
// CATATAN PENTING SOAL PEMAKAIAN POIN:
// `saldo_poin()` sudah mengecualikan batch yang lewat tanggal kedaluwarsa,
// jadi pelanggan TIDAK bisa menukar poin basi walau penyapu ini mati.
// Tugas penyapu adalah kebenaran pembukuan (baris 'expire' benar-benar ada),
// bukan mencegah kecurangan penukaran.
//
// Aman dijalankan berulang: hanguskan_poin() hanya menyentuh batch yang
// tanggalnya sudah lewat, dan penyamaan cache bersifat idempoten.
//
// Otorisasi: dua bentuk diterima, keduanya dibandingkan dengan CRON_SECRET.
//   - `Authorization: Bearer <CRON_SECRET>` -- bentuk bawaan Vercel Cron.
//   - `x-cron-secret: <CRON_SECRET>`       -- untuk pemanggil manual/luar.
// Kalau CRON_SECRET belum diisi, route menolak semua permintaan (fail closed)
// supaya tidak menjadi endpoint terbuka yang bisa menghanguskan poin
// seluruh pelanggan.
//
// Metode: GET (dipakai Vercel Cron) dan POST (panggilan manual). Keduanya
// menjalankan logika yang sama.
// ============================================================

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { adaKunciAdmin, getKlienAdmin } from "@/lib/supabase/admin";
import { ambilSemua } from "@/lib/supabase/ambil-semua";

/** Bandingkan dua string tanpa membocorkan panjang/isi lewat waktu respons. */
function samaAman(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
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

type BarisPelanggan = { id: string; nama: string; poin: number | null };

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

  if (!adaKunciAdmin()) {
    return NextResponse.json(
      { error: "Kunci service role belum diisi di server." },
      { status: 503 },
    );
  }

  const admin = getKlienAdmin();
  const hariIni = new Date().toISOString().slice(0, 10);

  // ---------- 1. Sapu poin yang sudah kedaluwarsa ----------
  const { data: hasilHangus, error: errorHangus } = await admin.rpc(
    "hanguskan_poin",
    { p_tanggal: hariIni },
  );

  if (errorHangus) {
    console.error(
      "[sapu poin] hanguskan_poin gagal",
      errorHangus.code,
      errorHangus.message,
    );
    return NextResponse.json(
      { error: "Gagal menyapu poin kedaluwarsa." },
      { status: 500 },
    );
  }

  const poinHangus =
    typeof hasilHangus === "number" ? hasilHangus : Number(hasilHangus) || 0;

  // ---------- 2. Samakan cache pelanggan.poin dengan ledger ----------
  const {
    data: daftarPelanggan,
    error: errorPelanggan,
    terpotong,
  } = await ambilSemua<BarisPelanggan>((dari, sampai) =>
    admin
      .from("pelanggan")
      .select("id, nama, poin")
      .order("id", { ascending: true })
      .range(dari, sampai),
  );

  if (errorPelanggan) {
    console.error("[sapu poin] baca pelanggan gagal", errorPelanggan);
    return NextResponse.json(
      { error: "Gagal membaca daftar pelanggan." },
      { status: 500 },
    );
  }
  if (terpotong) {
    console.warn("[sapu poin] daftar pelanggan terpotong di batas aman");
  }

  const cacheDiperbaiki: Array<{ nama: string; dari: number; jadi: number }> = [];
  let gagalPerbaiki = 0;

  for (const p of daftarPelanggan) {
    const { data: saldo, error: errorSaldo } = await admin.rpc("saldo_poin", {
      p_pelanggan_id: p.id,
    });
    if (errorSaldo) {
      gagalPerbaiki++;
      continue;
    }
    const angka = typeof saldo === "number" ? saldo : Number(saldo);
    if (!Number.isFinite(angka)) {
      gagalPerbaiki++;
      continue;
    }

    const cacheSekarang = p.poin ?? 0;
    if (angka === cacheSekarang) continue;

    const { error: errorUpdate } = await admin
      .from("pelanggan")
      .update({ poin: angka })
      .eq("id", p.id);

    if (errorUpdate) {
      gagalPerbaiki++;
      console.error("[sapu poin] gagal samakan cache", p.nama, errorUpdate.message);
      continue;
    }
    cacheDiperbaiki.push({ nama: p.nama, dari: cacheSekarang, jadi: angka });
  }

  return NextResponse.json({
    ok: true,
    tanggal: hariIni,
    poin_hangus: poinHangus,
    pelanggan_diperiksa: daftarPelanggan.length,
    cache_diperbaiki: cacheDiperbaiki,
    gagal_perbaiki: gagalPerbaiki,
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
