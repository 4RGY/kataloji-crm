// ============================================================
// Route API Pelanggan, Kataloji CRM
// ============================================================
// GET    -> daftar pelanggan + transaksi ringkas, atau ledger bila ?id=
// POST   -> tambah pelanggan
// PATCH  -> arsip / kembalikan pelanggan
//
// Otorisasi: wajib login. Penulisan hanya untuk peran yang boleh kelola
// pelanggan (wajibAdmin untuk tambah, peran staf untuk arsip).
//
// Logika tiap backend ada di src/lib/backend/<backend>/pelanggan.ts
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { wajibKelolaPelanggan } from "@/lib/supabase/izin-admin";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/pelanggan")
    : await import("@/lib/backend/supabase/pelanggan");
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
  const izin = await wajibKelolaPelanggan();
  if (!izin.ok) return izin.respons;
  const { handlePost } = await handler();
  return handlePost(request);
}

export async function PATCH(request: Request) {
  const masuk = await wajibMasuk();
  if (!masuk.ok) return masuk.respons;
  const { handlePatch } = await handler();
  return handlePatch(request);
}
