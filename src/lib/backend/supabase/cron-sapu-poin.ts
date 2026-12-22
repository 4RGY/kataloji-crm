// ============================================================
// Penyapu poin, backend Supabase (produksi)
// ============================================================
// Padanan Live dari src/lib/db/poin.ts hanguskanPoin():
//   - RPC hanguskan_poin(p_tanggal) menulis baris 'expire' ke point_ledger
//     untuk batch earn yang kedaluwarsa, lalu nolkan sisa batch asal dan
//     menyamakan cache pelanggan.poin. Semantiknya sama dengan versi SQLite.
//   - Fungsi itu SECURITY DEFINER, jadi hanya bisa dipanggil dengan kunci
//     service role dari server.
// Tidak ada logika poin yang ditulis ulang di sini: angka yang dikembalikan
// adalah poin yang benar-benar dihanguskan oleh database.
// ============================================================

import { NextResponse } from "next/server";
import { adaKunciAdmin, getKlienAdmin } from "@/lib/supabase/admin";
import { tanggalHariIni } from "@/lib/db";

export async function handleSapu() {
  if (!adaKunciAdmin()) {
    return NextResponse.json(
      { error: "Penyapu poin belum aktif: kunci service role belum diisi di server." },
      { status: 503 },
    );
  }

  const admin = getKlienAdmin();
  const hariIni = tanggalHariIni();

  const { data, error } = await admin.rpc("hanguskan_poin", { p_tanggal: hariIni });
  if (error) {
    console.error("[sapu poin] hanguskan_poin gagal", error.code, error.message);
    return NextResponse.json({ error: "Gagal menyapu poin kedaluwarsa." }, { status: 500 });
  }

  const poinHangus = typeof data === "number" ? data : Number(data) || 0;

  // Jumlah pelanggan hanya untuk kontrak respons (sama seperti versi SQLite).
  const { count } = await admin.from("pelanggan").select("id_pelanggan", { count: "exact", head: true });

  return NextResponse.json({
    ok: true,
    tanggal: hariIni,
    poin_hangus: poinHangus,
    pelanggan_diperiksa: count ?? 0,
    // hanguskan_poin di Live sudah menyamakan cache pelanggan.poin sendiri.
    cache_diperbaiki: [],
    gagal_perbaiki: 0,
  });
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
