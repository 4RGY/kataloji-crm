// ============================================================
// Route API Analitik, Kataloji CRM
// ============================================================
// Dispatcher baca-saja. Otorisasi: peran yang boleh melihat analitik.
//
// Logika tiap backend ada di src/lib/backend/<backend>/analitik.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { menuUntukPeran } from "@/lib/staf";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/analitik")
    : await import("@/lib/backend/supabase/analitik");
}

export async function GET() {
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
  if (!menuUntukPeran(profil?.role ?? null).pemasaran) {
    return NextResponse.json({ error: "Tidak berwenang." }, { status: 403 });
  }

  const { handleGet } = await handler();
  return handleGet();
}
