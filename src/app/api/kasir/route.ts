// ============================================================
// Route API Kasir/POS, Kataloji CRM
// ============================================================
// GET  -> data layar kasir (menu, kategori, promo, pengaturan, riwayat)
// GET ?detail=<id> -> rincian satu transaksi + item + pengaturan struk
// POST -> aksi: "transaksi" | "kas_kecil" | "pelanggan"
//
// Otorisasi: wajib login.
//
// Logika tiap backend ada di src/lib/backend/<backend>/kasir.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/kasir")
    : await import("@/lib/backend/supabase/kasir");
}

async function wajibMasuk() {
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
  return { ok: true as const };
}

export async function GET(request: Request) {
  const masuk = await wajibMasuk();
  if (!masuk.ok) return masuk.respons;
  const { handleGet } = await handler();
  return handleGet(request);
}

export async function POST(request: Request) {
  const masuk = await wajibMasuk();
  if (!masuk.ok) return masuk.respons;
  const { handlePost } = await handler();
  return handlePost(request);
}
