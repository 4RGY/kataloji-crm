// ============================================================
// Handler data Loyalitas (SQLite) — Kataloji CRM
// ============================================================
// GET /api/loyalitas -> { ledger: [...], pelanggan: [...] }
//
// Skema SQLite: tabel ledger_poin (id_ledger, jenis, jumlah_poin, sisa_poin)
// API memakai nama kolom Supabase (id, tipe, poin_masuk, poin_keluar, sisa).
// jumlah_poin negatif pada jenis "tukar" dipecah ke poin_keluar.
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/loyalitas.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

interface BarisLedger {
  id_ledger: string;
  id_pelanggan: string;
  id_transaksi: string | null;
  jenis: string;
  jumlah_poin: number;
  sisa_poin: number;
  kedaluwarsa_pada: string | null;
  keterangan: string | null;
  dibuat_pada: string;
}

interface BarisPelanggan {
  id_pelanggan: string;
  nama: string;
  nomor_whatsapp: string;
}

export async function handleGet() {
  const db = getDb();

  const ledger = db
    .prepare(
      `SELECT id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin, sisa_poin,
              kedaluwarsa_pada, keterangan, dibuat_pada
       FROM ledger_poin ORDER BY dibuat_pada DESC`,
    )
    .all() as BarisLedger[];

  const pelanggan = db
    .prepare(
      `SELECT id_pelanggan, nama, nomor_whatsapp FROM pelanggan
       WHERE diarsipkan_pada IS NULL ORDER BY dibuat_pada DESC`,
    )
    .all() as BarisPelanggan[];

  return NextResponse.json({
    ledger: ledger.map((b) => ({
      id: b.id_ledger,
      pelanggan_id: b.id_pelanggan,
      transaksi_id: b.id_transaksi,
      tipe: b.jenis,
      poin_masuk: b.jumlah_poin > 0 ? b.jumlah_poin : 0,
      poin_keluar: b.jumlah_poin < 0 ? -b.jumlah_poin : 0,
      sisa: b.sisa_poin,
      kedaluwarsa_pada: b.kedaluwarsa_pada,
      keterangan: b.keterangan,
      created_at: b.dibuat_pada,
    })),
    pelanggan: pelanggan.map((p) => ({
      id: p.id_pelanggan,
      nama: p.nama,
      whatsapp: p.nomor_whatsapp,
    })),
  });
}
