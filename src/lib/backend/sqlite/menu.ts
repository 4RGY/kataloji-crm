// ============================================================
// Handler data Menu (SQLite) — Kataloji CRM
// ============================================================
// GET    /api/menu          -> { menu: [...], kategori: [...] }
// POST   /api/menu          -> tambah menu
// PATCH  /api/menu          -> ubah menu (body wajib berisi id)
// DELETE /api/menu?id=...   -> hapus menu
//
// Bentuk respons SAMA dengan versi Supabase (src/lib/backend/supabase/menu.ts)
// supaya halaman tidak perlu tahu backend mana yang aktif.
//
// Skema SQLite memakai id_menu / id_kategori, sedangkan API memakai
// id / kategori_id seperti frontend. Pemetaan dilakukan di sini.
// ============================================================

import { NextResponse } from "next/server";
import { getDb, nomorBerikutnya, waktuSekarang } from "@/lib/db";

interface BarisMenu {
  id_menu: string;
  nama: string;
  harga: number;
  gambar_url: string | null;
  id_kategori: string | null;
  aktif: number;
}

function keApi(b: BarisMenu) {
  return {
    id: b.id_menu,
    nama: b.nama,
    harga: b.harga,
    gambar_url: b.gambar_url,
    kategori_id: b.id_kategori,
    aktif: b.aktif === 1,
  };
}

export async function handleGet() {
  const db = getDb();
  const menu = db
    .prepare(`SELECT id_menu, nama, harga, gambar_url, id_kategori, aktif FROM menu ORDER BY nama`)
    .all() as BarisMenu[];
  const kategori = db
    .prepare(`SELECT id_kategori AS id, nama, urutan FROM menu_kategori ORDER BY urutan`)
    .all();
  return NextResponse.json({ menu: menu.map(keApi), kategori });
}

type MasukanMenu = {
  nama?: unknown;
  harga?: unknown;
  kategori_id?: unknown;
  gambar_url?: unknown;
  aktif?: unknown;
};

function bacaMasukan(body: MasukanMenu) {
  const nama = typeof body.nama === "string" ? body.nama.trim() : "";
  const harga = Number(body.harga);
  if (!nama) throw new Error("Nama menu wajib diisi.");
  if (!Number.isFinite(harga) || harga <= 0) throw new Error("Harga harus lebih dari 0.");
  return {
    nama,
    harga: Math.round(harga),
    kategori_id: typeof body.kategori_id === "string" && body.kategori_id ? body.kategori_id : null,
    gambar_url: typeof body.gambar_url === "string" && body.gambar_url ? body.gambar_url : null,
    aktif: body.aktif === false || body.aktif === 0 ? 0 : 1,
  };
}

export async function handlePost(request: Request) {
  try {
    const data = bacaMasukan((await request.json()) as MasukanMenu);
    const db = getDb();
    const id = nomorBerikutnya("menu", "MNU");
    db.prepare(
      `INSERT INTO menu (id_menu, nama, harga, gambar_url, id_kategori, aktif, dibuat_pada, diubah_pada)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, data.nama, data.harga, data.gambar_url, data.kategori_id, data.aktif, waktuSekarang(), waktuSekarang());
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal menyimpan menu." },
      { status: 400 },
    );
  }
}

export async function handlePatch(request: Request) {
  try {
    const body = (await request.json()) as MasukanMenu & { id?: unknown };
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) throw new Error("id menu wajib dikirim.");
    const data = bacaMasukan(body);
    const db = getDb();
    const hasil = db
      .prepare(
        `UPDATE menu SET nama = ?, harga = ?, gambar_url = ?, id_kategori = ?, aktif = ?, diubah_pada = ?
         WHERE id_menu = ?`,
      )
      .run(data.nama, data.harga, data.gambar_url, data.kategori_id, data.aktif, waktuSekarang(), id);
    if (hasil.changes === 0) {
      return NextResponse.json({ error: "Menu tidak ditemukan." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mengubah menu." },
      { status: 400 },
    );
  }
}

export async function handleDelete(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id menu wajib dikirim." }, { status: 400 });
  const db = getDb();
  const hasil = db.prepare(`DELETE FROM menu WHERE id_menu = ?`).run(id);
  if (hasil.changes === 0) {
    return NextResponse.json({ error: "Menu tidak ditemukan." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
