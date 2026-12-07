// ============================================================
// Handler data Promo (Supabase) — Kataloji CRM
// ============================================================
// GET    /api/promo        -> { promo: [...] }
// POST   /api/promo        -> tambah promo
// PATCH  /api/promo        -> ubah promo (body wajib berisi id)
// DELETE /api/promo?id=... -> hapus promo
//
// Bentuk respons SAMA dengan versi SQLite (src/lib/backend/sqlite/promo.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

export async function handleGet() {
  const admin = getKlienAdmin();
  const { data, error } = await admin
    .from("promo")
    .select("*")
    .order("dibuat_pada", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ promo: (data ?? []).map((p: Record<string, unknown>) => ({ ...p, id: p.id_promo })) }, { status: 200 });
}

const TIPE_VALID = ["diskon_persen", "diskon_tetap", "bundle"] as const;

type MasukanPromo = {
  nama?: unknown;
  tipe?: unknown;
  nilai?: unknown;
  syarat_min?: unknown;
  aktif?: unknown;
  berlaku_mulai?: unknown;
  berlaku_sampai?: unknown;
};

function bacaMasukan(body: MasukanPromo) {
  const nama = typeof body.nama === "string" ? body.nama.trim() : "";
  if (!nama) throw new Error("Nama promo wajib diisi.");
  const tipe = typeof body.tipe === "string" ? body.tipe : "";
  if (!TIPE_VALID.includes(tipe as (typeof TIPE_VALID)[number])) {
    throw new Error(`Tipe promo tidak dikenal: "${tipe}".`);
  }
  const nilai = Number(body.nilai);
  if (!Number.isFinite(nilai) || nilai <= 0) throw new Error("Nilai promo harus lebih dari 0.");
  if (tipe === "diskon_persen" && nilai > 100) {
    throw new Error("Diskon persen tidak boleh lebih dari 100%.");
  }
  const syarat = Number(body.syarat_min ?? 0);
  if (!Number.isFinite(syarat) || syarat < 0) throw new Error("Syarat minimum tidak boleh minus.");
  const teksAtauNull = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim() : null;
  return {
    nama,
    tipe,
    nilai: Math.round(nilai),
    syarat_min: Math.round(syarat),
    aktif: !(body.aktif === false || body.aktif === 0),
    berlaku_mulai: teksAtauNull(body.berlaku_mulai),
    berlaku_sampai: teksAtauNull(body.berlaku_sampai),
  };
}

export async function handlePost(request: Request) {
  try {
    const data = bacaMasukan((await request.json()) as MasukanPromo);
    const admin = getKlienAdmin();
    const { data: dibuat, error } = await admin.from("promo").insert(data).select("id_promo").single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ id: dibuat.id_promo }, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal menyimpan promo." },
      { status: 400 },
    );
  }
}

export async function handlePatch(request: Request) {
  try {
    const body = (await request.json()) as MasukanPromo & { id?: unknown };
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) throw new Error("id promo wajib dikirim.");
    const data = bacaMasukan(body);
    const admin = getKlienAdmin();
    const { error } = await admin.from("promo").update(data).eq("id_promo", id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mengubah promo." },
      { status: 400 },
    );
  }
}

export async function handleDelete(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id promo wajib dikirim." }, { status: 400 });
  const admin = getKlienAdmin();
  const { error } = await admin.from("promo").delete().eq("id_promo", id);
  // Id bukan UUID yang sah -> Postgres menolak sintaks, perlakukan sebagai
  // "tidak ditemukan" agar perilakunya sama dengan backend SQLite.
  if (error) {
    if (/invalid input syntax/i.test(error.message)) {
      return NextResponse.json({ error: "Promo tidak ditemukan." }, { status: 404 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
