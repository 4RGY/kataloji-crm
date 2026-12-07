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
  let q = admin
    .from("transaksi")
    .select("total, dicatat_oleh, dicatat_oleh_nama, dibuat_pada, tanggal_majoo")
    .order("dibuat_pada", { ascending: false });
  if (dari) q = q.gte("dibuat_pada", dari);
  if (sampai) q = q.lte("dibuat_pada", sampai);

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ transaksi: data ?? [] });
}
