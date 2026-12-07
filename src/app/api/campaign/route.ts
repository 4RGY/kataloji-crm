// ============================================================
// Route API Campaign, Kataloji CRM
// ============================================================
// GET  -> data segmen (pelanggan, transaksi, ledger, riwayat kirim)
// POST -> catat pengiriman campaign
//
// Otorisasi: hanya peran pemasaran (bolehLihatPemasaran).
//
// Logika tiap backend ada di src/lib/backend/<backend>/campaign.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { bolehLihatPemasaran } from "@/lib/staf";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/campaign")
    : await import("@/lib/backend/supabase/campaign");
}

async function periksaIzin() {
  const supabase = await createClient();
  const { data: sesi } = await supabase.auth.getUser();
  if (!sesi?.user) {
    return {
      ok: false as const,
      respons: NextResponse.json(
        { error: "Anda belum masuk. Silakan masuk ulang." },
        { status: 401 },
      ),
    };
  }
  const { data: profil } = await supabase
    .from("profile")
    .select("role")
    .eq("id", sesi.user.id)
    .maybeSingle();
  if (!bolehLihatPemasaran(profil?.role ?? null)) {
    return {
      ok: false as const,
      respons: NextResponse.json({ error: "Tidak berwenang." }, { status: 403 }),
    };
  }
  return { ok: true as const };
}

export async function GET() {
  const izin = await periksaIzin();
  if (!izin.ok) return izin.respons;
  const { handleGet } = await handler();
  return handleGet();
}

export async function POST(request: Request) {
  const izin = await periksaIzin();
  if (!izin.ok) return izin.respons;
  const { handlePost } = await handler();
  return handlePost(request);
}
