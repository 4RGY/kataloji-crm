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

  const transaksiRaw = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
    admin
      .from("transaksi")
      .select("id_transaksi, total, diskon, potongan_poin, poin_didapat, id_pelanggan, dibuat_pada, tanggal_majoo, sumber")
      .order("dibuat_pada", { ascending: false })
      .range(dari, sampai),
  );

  const pelangganRaw = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
    admin
      .from("pelanggan")
      .select("id_pelanggan, dibuat_pada, nama")
      .order("dibuat_pada", { ascending: false })
      .range(dari, sampai),
  );

  // Kegagalan membaca buku besar poin tidak menggagalkan dashboard:
  // omzet tetap tampil, hanya papan loyalitas kosong.
  let ledger: Record<string, unknown>[] = [];
  try {
    ledger = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
      admin
        .from("ledger_poin")
        .select("id_pelanggan, tipe, poin_masuk, poin_keluar, sisa, kedaluwarsa_pada, created_at")
        .order("created_at", { ascending: false })
        .range(dari, sampai),
    );
  } catch {
    ledger = [];
  }

  const transaksi = transaksiRaw.map((r) => ({
    id: r.id_transaksi,
    total: r.total,
    diskon: r.diskon,
    poin_dipakai: r.potongan_poin,
    poin_didapat: r.poin_didapat,
    pelanggan_id: r.id_pelanggan,
    created_at: r.dibuat_pada,
    tanggal_majoo: r.tanggal_majoo,
    source: r.sumber,
  }));

  const pelanggan = pelangganRaw.map((r) => ({
    id: r.id_pelanggan,
    created_at: r.dibuat_pada,
    nama: r.nama,
  }));

  const ledgerBersih = ledger.map((r) => ({
    pelanggan_id: r.id_pelanggan,
    tipe: r.tipe,
    poin_masuk: r.poin_masuk,
    poin_keluar: r.poin_keluar,
    sisa: r.sisa,
    kedaluwarsa_pada: r.kedaluwarsa_pada,
  }));

  return NextResponse.json({ transaksi, pelanggan, ledger: ledgerBersih });
}
