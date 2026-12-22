// ============================================================
// Handler data Loyalitas (Supabase) — Kataloji CRM
// ============================================================
// GET /api/loyalitas -> { ledger: [...], pelanggan: [...] }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/loyalitas.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

// PostgREST memotong respons di 1000 baris tanpa memberi tahu, jadi data
// diambil per halaman sampai habis (pola yang sama dengan ambilSemua,
// tapi versi ini berjalan di server dengan klien admin).
const UKURAN_HALAMAN = 1000;
const BATAS_AMAN = 20000;

async function ambilSemuaServer<T>(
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
    const ledger = await ambilSemuaServer<Record<string, unknown>>((dari, sampai) =>
      admin
        .from("ledger_poin")
        .select(
          "id_ledger, id_pelanggan, id_transaksi, tipe, poin_masuk, poin_keluar, sisa, kedaluwarsa_pada, keterangan, created_at",
        )
        .order("created_at", { ascending: false })
        .range(dari, sampai),
    );

    // Kegagalan membaca daftar pelanggan TIDAK menggagalkan halaman:
    // angka poin tetap benar, hanya namanya yang belum terbaca.
    let pelanggan: Record<string, unknown>[] = [];
    try {
      pelanggan = await ambilSemuaServer<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("pelanggan")
          .select("id_pelanggan, nama, nomor_whatsapp")
          .order("dibuat_pada", { ascending: false })
          .range(dari, sampai),
      );
    } catch {
      pelanggan = [];
    }

    const pelangganBersih = pelanggan.map((p) => ({
      id: p.id_pelanggan,
      nama: p.nama,
      whatsapp: p.nomor_whatsapp,
    }));

    const ledgerBersih = ledger.map((r) => ({
      id: r.id_ledger,
      pelanggan_id: r.id_pelanggan,
      transaksi_id: r.id_transaksi,
      tipe: r.tipe,
      poin_masuk: r.poin_masuk,
      poin_keluar: r.poin_keluar,
      sisa: r.sisa,
      kedaluwarsa_pada: r.kedaluwarsa_pada,
      keterangan: r.keterangan,
      created_at: r.created_at,
    }));

    return NextResponse.json({ ledger: ledgerBersih, pelanggan: pelangganBersih });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memuat data loyalitas." },
      { status: 500 },
    );
  }
}
