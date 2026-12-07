// ============================================================
// Route API Dashboard, Kataloji CRM
// ============================================================
// Dispatcher baca-saja untuk ringkasan beranda.
//
// Logika tiap backend ada di src/lib/backend/<backend>/dashboard.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/dashboard")
    : await import("@/lib/backend/supabase/dashboard");
}

export async function GET() {
  const supabase = await createClient();
  const { data: sesi } = await supabase.auth.getUser();
  if (!sesi?.user) {
    return NextResponse.json({ error: "Anda belum masuk. Silakan masuk ulang." }, { status: 401 });
  }
  const { handleGet } = await handler();
  return handleGet();
}
