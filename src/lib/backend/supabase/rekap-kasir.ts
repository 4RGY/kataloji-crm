// ============================================================
// Handler data Rekap Kasir (Supabase) — Kataloji CRM
// ============================================================
// GET /api/rekap-kasir?dari=..&sampai=..  -> { transaksi: [...] }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/rekap-kasir.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

export async function handleGet(request: Request) {
  const url = new URL(request.url);
  const dari = url.searchParams.get("dari");
  const sampai = url.searchParams.get("sampai");

  const admin = getKlienAdmin();
  // Live schema: id_pencatat (uuid staf) & nama_pencatat (nama staf).
  // Sebelumnya select `dicatat_oleh` yang tidak ada di DB -> error 42703
  // sehingga seluruh rekap gagal dimuat. Halaman membaca properti
  // dicatat_oleh / dicatat_oleh_nama, jadi dipetakan di sini.
  let q = admin
    .from("transaksi")
    .select("total, id_pencatat, nama_pencatat, dibuat_pada, tanggal_majoo")
    .order("dibuat_pada", { ascending: false });
  if (dari) q = q.gte("dibuat_pada", dari);
  if (sampai) q = q.lte("dibuat_pada", sampai);

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const transaksi = (data ?? []).map((r: Record<string, unknown>) => ({
    total: r.total,
    dicatat_oleh: r.id_pencatat ?? null,
    dicatat_oleh_nama: r.nama_pencatat ?? null,
    created_at: r.dibuat_pada,
    tanggal_majoo: r.tanggal_majoo,
  }));
  return NextResponse.json({ transaksi });
}
