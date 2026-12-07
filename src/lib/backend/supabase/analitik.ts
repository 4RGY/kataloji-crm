// ============================================================
// Handler data Analitik (Supabase) — Kataloji CRM
// ============================================================
// GET /api/analitik -> { transaksi, pelanggan, penukaran }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/analitik.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

const UKURAN_HALAMAN = 1000;
const BATAS_AMAN = 20000;

async function ambilSemua<T>(
  bangun: (dari: number, sampai: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const semua: T[] = [];
  for (let dari = 0; dari < BATAS_AMAN; dari += UKURAN_HALAMAN) {
    const { data, error } = await bangun(dari, dari + UKURAN_HALAMAN - 1);
    if (error) throw new Error(error.message);
    const potongan = data ?? [];
    semua.push(...potongan);
    if (potongan.length < UKURAN_HALAMAN) break;
  }
  return semua;
}

export async function handleGet() {
  const admin = getKlienAdmin();
  try {
    const [transaksi, pelanggan, penukaran] = await Promise.all([
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("transaksi")
          .select("id, total, diskon, poin_dipakai, poin_didapat, pelanggan_id, created_at, tanggal_majoo, items, source")
          .order("created_at", { ascending: true })
          .range(dari, sampai),
      ),
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("pelanggan")
          .select("id, nama, tgl_lahir, created_at, poin")
          .order("created_at", { ascending: true })
          .range(dari, sampai),
      ),
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("point_ledger")
          .select("pelanggan_id, poin_keluar, created_at, transaksi_id")
          .eq("tipe", "redeem")
          .order("created_at", { ascending: true })
          .range(dari, sampai),
      ),
    ]);
    return NextResponse.json({ transaksi, pelanggan, penukaran });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memuat data analitik." },
      { status: 500 },
    );
  }
}
