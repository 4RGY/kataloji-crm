// ============================================================
// Route API Tukar Poin, Kataloji CRM
// ============================================================
// Dispatcher. Autentikasi SESI USER dicek di sini (tetap Supabase),
// lalu role staf + data poin diproses sesuai DATA_BACKEND:
//   sqlite   -> lokal dev (role dari tabel pengguna, ledger FIFO SQLite)
//   supabase -> produksi (role dari tabel profile, RPC tukar_poin)
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { pakaiSqlite } from "@/lib/backend";

export async function POST(request: Request) {
  const sesi = await createClient();
  const {
    data: { user },
  } = await sesi.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sesi login habis. Masuk ulang dulu." }, { status: 401 });
  }

  if (pakaiSqlite()) {
    const { handlePost } = await import("@/lib/backend/sqlite/poin-redeem");
    return handlePost(request, user);
  }
  const { handlePost } = await import("@/lib/backend/supabase/poin-redeem");
  return handlePost(request, user);
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
