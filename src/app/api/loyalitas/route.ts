// ============================================================
// Route API Loyalitas, Kataloji CRM
// ============================================================
// Dispatcher baca-saja untuk buku besar poin + daftar pelanggan.
//
// Logika tiap backend ada di src/lib/backend/<backend>/loyalitas.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/loyalitas")
    : await import("@/lib/backend/supabase/loyalitas");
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
