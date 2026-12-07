// ============================================================
// Handler data Dashboard (Supabase) — Kataloji CRM
// ============================================================
// GET /api/dashboard -> { transaksi, pelanggan, ledger }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/dashboard.ts).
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

  const transaksi = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
    admin
      .from("transaksi")
      .select("id, total, diskon, poin_dipakai, poin_didapat, created_at, tanggal_majoo, pelanggan_id, source")
      .order("created_at", { ascending: false })
      .range(dari, sampai),
  );

  const pelanggan = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
    admin
      .from("pelanggan")
      .select("id, created_at, nama")
      .order("created_at", { ascending: false })
      .range(dari, sampai),
  );

  // Kegagalan membaca buku besar poin tidak menggagalkan dashboard:
  // omzet tetap tampil, hanya papan loyalitas kosong.
  let ledger: Record<string, unknown>[] = [];
  try {
    ledger = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
      admin
        .from("point_ledger")
        .select("pelanggan_id, tipe, poin_masuk, poin_keluar, sisa, kedaluwarsa_pada")
        .order("created_at", { ascending: false })
        .range(dari, sampai),
    );
  } catch {
    ledger = [];
  }

  return NextResponse.json({ transaksi, pelanggan, ledger });
}
