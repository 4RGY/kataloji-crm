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
    const [transaksiMentah, pelangganMentah, penukaran] = await Promise.all([
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("transaksi")
          .select("id_transaksi, total, diskon, potongan_poin, poin_didapat, id_pelanggan, dibuat_pada, tanggal_majoo, items, sumber")
          .order("dibuat_pada", { ascending: true })
          .range(dari, sampai),
      ),
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("pelanggan")
          .select("id_pelanggan, nama, tgl_lahir, dibuat_pada, poin")
          .order("dibuat_pada", { ascending: true })
          .range(dari, sampai),
      ),
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("ledger_poin")
          .select("id_pelanggan, poin_keluar, created_at, id_transaksi")
          .eq("tipe", "redeem")
          .order("created_at", { ascending: true })
          .range(dari, sampai),
      ),
    ]);
    // Petakan ke nama field yang dikonsumsi frontend (English).
    const transaksi = transaksiMentah.map((r) => ({
      id: r.id_transaksi,
      total: r.total,
      diskon: r.diskon,
      poin_dipakai: r.potongan_poin,
      poin_didapat: r.poin_didapat,
      pelanggan_id: r.id_pelanggan,
      created_at: r.dibuat_pada,
      tanggal_majoo: r.tanggal_majoo,
      items: r.items,
      source: r.sumber,
    }));
    const pelanggan = pelangganMentah.map((r) => ({
      id: r.id_pelanggan,
      nama: r.nama,
      tgl_lahir: r.tgl_lahir,
      created_at: r.dibuat_pada,
      poin: r.poin,
    }));
    const penukaranBersih = penukaran.map((r) => ({
      pelanggan_id: r.id_pelanggan,
      poin_keluar: r.poin_keluar,
      created_at: r.created_at,
      transaksi_id: r.id_transaksi,
    }));
    return NextResponse.json({ transaksi, pelanggan, penukaran: penukaranBersih });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memuat data analitik." },
      { status: 500 },
    );
  }
}
