// ============================================================
// Handler data Analitik (SQLite) — Kataloji CRM
// ============================================================
// GET /api/analitik -> { transaksi, pelanggan, penukaran }
//
// Pemetaan dari skema SQLite ke nama API Supabase:
//   potongan_poin -> poin_dipakai, id_pelanggan -> pelanggan_id,
//   dibuat_pada -> created_at, sumber -> source,
//   tanggal_lahir -> tgl_lahir, jenis "tukar" -> tipe "redeem"
//
// Kolom poin_didapat dan poin pelanggan tidak disimpan di SQLite:
//   - poin_didapat dihitung dari poin_masuk ledger per transaksi
//   - poin pelanggan dihitung dari saldo ledger (sisa_poin terbaru)
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/analitik.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function handleGet() {
  const db = getDb();

  // Poin yang didapat per transaksi = total poin_masuk pada ledger transaksi itu.
  const transaksi = db
    .prepare(
      `SELECT t.id_transaksi AS id, t.total, t.diskon,
              t.potongan_poin AS poin_dipakai,
              COALESCE((SELECT SUM(l.jumlah_poin) FROM ledger_poin l
                        WHERE l.id_transaksi = t.id_transaksi AND l.jumlah_poin > 0), 0) AS poin_didapat,
              t.id_pelanggan AS pelanggan_id, t.dibuat_pada AS created_at,
              t.tanggal_majoo, t.items, t.sumber AS source
       FROM transaksi t ORDER BY t.dibuat_pada ASC`,
    )
    .all() as Record<string, unknown>[];

  // Poin aktif pelanggan = sisa_poin dari baris ledger terbaru miliknya.
  const pelanggan = db
    .prepare(
      `SELECT p.id_pelanggan AS id, p.nama, p.tanggal_lahir AS tgl_lahir,
              p.dibuat_pada AS created_at,
              COALESCE((SELECT l.sisa_poin FROM ledger_poin l
                        WHERE l.id_pelanggan = p.id_pelanggan
                        ORDER BY l.dibuat_pada DESC LIMIT 1), 0) AS poin
       FROM pelanggan p ORDER BY p.dibuat_pada ASC`,
    )
    .all() as Record<string, unknown>[];

  const penukaran = db
    .prepare(
      `SELECT id_pelanggan AS pelanggan_id,
              ABS(jumlah_poin) AS poin_keluar,
              dibuat_pada AS created_at,
              id_transaksi AS transaksi_id
       FROM ledger_poin WHERE jenis = 'tukar' ORDER BY dibuat_pada ASC`,
    )
    .all() as Record<string, unknown>[];

  return NextResponse.json({ transaksi, pelanggan, penukaran });
}
