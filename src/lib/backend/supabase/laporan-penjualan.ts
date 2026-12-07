// ============================================================
// Handler data Laporan Penjualan (Supabase) — Kataloji CRM
// ============================================================
// GET /api/laporan-penjualan -> { transaksi: [...], terpotong: boolean }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/laporan-penjualan.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

const UKURAN_HALAMAN = 1000;
const BATAS_AMAN = 20000;

export async function handleGet() {
  const admin = getKlienAdmin();
  const semua: Record<string, unknown>[] = [];

  for (let dari = 0; dari < BATAS_AMAN; dari += UKURAN_HALAMAN) {
    const { data, error } = await admin
      .from("transaksi")
      .select("total, diskon, potongan_poin, dibuat_pada, tanggal_majoo, sumber")
      .order("dibuat_pada", { ascending: false })
      .range(dari, dari + UKURAN_HALAMAN - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const potongan = (data ?? []).map((r) => ({
      total: r.total,
      diskon: r.diskon,
      poin_dipakai: r.potongan_poin,
      created_at: r.dibuat_pada,
      tanggal_majoo: r.tanggal_majoo,
      source: r.sumber,
    }));
    semua.push(...potongan);
    if (potongan.length < UKURAN_HALAMAN) {
      return NextResponse.json({ transaksi: semua, terpotong: false });
    }
  }

  return NextResponse.json({ transaksi: semua, terpotong: true });
}
