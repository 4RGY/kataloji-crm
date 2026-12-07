// ============================================================
// Handler data Rekap Kasir (SQLite) — Kataloji CRM
// ============================================================
// GET /api/rekap-kasir?dari=..&sampai=..  -> { transaksi: [...] }
//
// Hanya membaca kolom ringan yang dibutuhkan rekap:
// total, dicatat_oleh, dicatat_oleh_nama, created_at, tanggal_majoo.
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/rekap-kasir.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function handleGet(request: Request) {
  const url = new URL(request.url);
  const dari = url.searchParams.get("dari");
  const sampai = url.searchParams.get("sampai");

  const db = getDb();
  // Skema SQLite memakai id_pencatat/nama_pencatat; API memakai nama kolom
  // Supabase (dicatat_oleh/dicatat_oleh_nama) supaya frontend tidak berubah.
  let sql = `SELECT total, id_pencatat AS dicatat_oleh, nama_pencatat AS dicatat_oleh_nama,
                    dibuat_pada AS created_at, tanggal_majoo
             FROM transaksi`;
  const syarat: string[] = [];
  const nilai: string[] = [];
  if (dari) { syarat.push("dibuat_pada >= ?"); nilai.push(dari); }
  if (sampai) { syarat.push("dibuat_pada <= ?"); nilai.push(sampai); }
  if (syarat.length) sql += ` WHERE ${syarat.join(" AND ")}`;
  sql += " ORDER BY dibuat_pada DESC";

  const transaksi = db.prepare(sql).all(...nilai);
  return NextResponse.json({ transaksi });
}
