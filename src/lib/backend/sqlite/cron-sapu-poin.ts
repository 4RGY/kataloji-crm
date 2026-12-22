// ============================================================
// Penyapu poin, backend SQLite (lokal dev)
// ============================================================
// Isi asli dari route /api/cron/sapu-poin, dipindah apa adanya ke sini
// supaya route tinggal memilih backend. Perilakunya tidak berubah.
// ============================================================

import { NextResponse } from "next/server";
import { getDb, tanggalHariIni } from "@/lib/db";
import { hanguskanPoin } from "@/lib/db/poin";

export async function handleSapu() {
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
