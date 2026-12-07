// ============================================================
// Route API Rekap Kasir, Kataloji CRM
// ============================================================
// Dispatcher baca-saja. Otorisasi: hanya peran yang boleh melihat rekap.
//
// Logika tiap backend ada di src/lib/backend/<backend>/rekap-kasir.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { bolehLihatRekap } from "@/lib/staf";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/rekap-kasir")
    : await import("@/lib/backend/supabase/rekap-kasir");
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: sesi } = await supabase.auth.getUser();
  if (!sesi?.user) {
    return NextResponse.json({ error: "Anda belum masuk. Silakan masuk ulang." }, { status: 401 });
  }
  const { data: profil } = await supabase
    .from("profile")
    .select("role")
    .eq("id", sesi.user.id)
    .maybeSingle();
  if (!bolehLihatRekap(profil?.role ?? null)) {
    return NextResponse.json({ error: "Tidak berwenang." }, { status: 403 });
  }

  const { handleGet } = await handler();
  return handleGet(request);
}
