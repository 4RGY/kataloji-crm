// ============================================================
// Handler data Dashboard (SQLite) — Kataloji CRM
// ============================================================
// GET /api/dashboard -> { transaksi, pelanggan, ledger }
//
// Pemetaan skema SQLite ke nama API Supabase:
//   potongan_poin -> poin_dipakai, id_pelanggan -> pelanggan_id,
//   dibuat_pada -> created_at, sumber -> source,
//   jenis "masuk"/"tukar" -> tipe, jumlah_poin dipecah ke poin_masuk/poin_keluar
//
// poin_didapat dihitung dari ledger per transaksi (SQLite tidak menyimpannya).
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/dashboard.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function handleGet() {
  const db = getDb();

  const transaksi = db
    .prepare(
      `SELECT t.id_transaksi AS id, t.total, t.diskon,
              t.potongan_poin AS poin_dipakai,
              COALESCE((SELECT SUM(l.jumlah_poin) FROM ledger_poin l
                        WHERE l.id_transaksi = t.id_transaksi AND l.jumlah_poin > 0), 0) AS poin_didapat,
              t.dibuat_pada AS created_at, t.tanggal_majoo,
              t.id_pelanggan AS pelanggan_id, t.sumber AS source
       FROM transaksi t ORDER BY t.dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  const pelanggan = db
    .prepare(
      `SELECT id_pelanggan AS id, dibuat_pada AS created_at, nama
       FROM pelanggan ORDER BY dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  const ledger = db
    .prepare(
      `SELECT id_pelanggan AS pelanggan_id, jenis AS tipe,
              CASE WHEN jumlah_poin > 0 THEN jumlah_poin ELSE 0 END AS poin_masuk,
              CASE WHEN jumlah_poin < 0 THEN -jumlah_poin ELSE 0 END AS poin_keluar,
              sisa_poin AS sisa, kedaluwarsa_pada
       FROM ledger_poin ORDER BY dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  return NextResponse.json({ transaksi, pelanggan, ledger });
}
