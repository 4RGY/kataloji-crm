// ============================================================
// Handler data Laporan Penjualan (SQLite) — Kataloji CRM
// ============================================================
// GET /api/laporan-penjualan -> { transaksi: [...], terpotong: boolean }
//
// Kolom SQLite dipetakan ke nama API Supabase:
//   potongan_poin -> poin_dipakai, sumber -> source, dibuat_pada -> created_at
//
// terpotong=true bila jumlah baris menembus batas aman, supaya halaman bisa
// jujur bahwa angkanya belum lengkap (bukan diam-diam tampil lebih kecil).
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/laporan-penjualan.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

const BATAS_AMAN = 20000;

export async function handleGet() {
  const db = getDb();
  const baris = db
    .prepare(
      `SELECT total, diskon, potongan_poin AS poin_dipakai, dibuat_pada AS created_at,
              tanggal_majoo, sumber AS source
       FROM transaksi ORDER BY dibuat_pada DESC LIMIT ?`,
    )
    .all(BATAS_AMAN + 1) as Record<string, unknown>[];

  const terpotong = baris.length > BATAS_AMAN;
  return NextResponse.json({
    transaksi: terpotong ? baris.slice(0, BATAS_AMAN) : baris,
    terpotong,
  });
}
