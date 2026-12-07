// ============================================================
// Handler data Promo (SQLite) — Kataloji CRM
// ============================================================
// GET    /api/promo        -> { promo: [...] }
// POST   /api/promo        -> tambah promo
// PATCH  /api/promo        -> ubah promo (body wajib berisi id)
// DELETE /api/promo?id=... -> hapus promo
//
// Bentuk respons SAMA dengan versi Supabase (src/lib/backend/supabase/promo.ts)
// supaya halaman tidak perlu tahu backend mana yang aktif.
//
// Skema SQLite memakai id_promo + dibuat_pada, API memakai id + created_at
// seperti frontend. Pemetaan dilakukan di sini.
// ============================================================

import { NextResponse } from "next/server";
import { getDb, nomorBerikutnya } from "@/lib/db";

interface BarisPromo {
  id_promo: string;
  nama: string;
  tipe: string;
  nilai: number;
  syarat_min: number;
  aktif: number;
  berlaku_mulai: string | null;
  berlaku_sampai: string | null;
  dibuat_pada: string;
}

function keApi(b: BarisPromo) {
  return {
    id: b.id_promo,
    nama: b.nama,
    tipe: b.tipe,
    nilai: b.nilai,
    syarat_min: b.syarat_min,
    aktif: b.aktif === 1,
    berlaku_mulai: b.berlaku_mulai,
    berlaku_sampai: b.berlaku_sampai,
    created_at: b.dibuat_pada,
  };
}

export async function handleGet() {
  const db = getDb();
  const promo = db
    .prepare(
      `SELECT id_promo, nama, tipe, nilai, syarat_min, aktif, berlaku_mulai, berlaku_sampai, dibuat_pada
       FROM promo ORDER BY dibuat_pada DESC`,
    )
    .all() as BarisPromo[];
  return NextResponse.json({ promo: promo.map(keApi) });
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
    aktif: !(body.aktif === false || body.aktif === 0) ? 1 : 0,
    berlaku_mulai: teksAtauNull(body.berlaku_mulai),
    berlaku_sampai: teksAtauNull(body.berlaku_sampai),
  };
}

export async function handlePost(request: Request) {
  try {
    const data = bacaMasukan((await request.json()) as MasukanPromo);
    const db = getDb();
    const id = nomorBerikutnya("promo", "PRM");
    db.prepare(
      `INSERT INTO promo (id_promo, nama, tipe, nilai, syarat_min, aktif, berlaku_mulai, berlaku_sampai)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, data.nama, data.tipe, data.nilai, data.syarat_min, data.aktif, data.berlaku_mulai, data.berlaku_sampai);
    return NextResponse.json({ id }, { status: 201 });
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
    const db = getDb();
    const hasil = db
      .prepare(
        `UPDATE promo SET nama = ?, tipe = ?, nilai = ?, syarat_min = ?, aktif = ?, berlaku_mulai = ?, berlaku_sampai = ?
         WHERE id_promo = ?`,
      )
      .run(data.nama, data.tipe, data.nilai, data.syarat_min, data.aktif, data.berlaku_mulai, data.berlaku_sampai, id);
    if (hasil.changes === 0) {
      return NextResponse.json({ error: "Promo tidak ditemukan." }, { status: 404 });
    }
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
  const db = getDb();
  const hasil = db.prepare(`DELETE FROM promo WHERE id_promo = ?`).run(id);
  if (hasil.changes === 0) {
    return NextResponse.json({ error: "Promo tidak ditemukan." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
