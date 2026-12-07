// ============================================================
// Handler data Menu (Supabase) — Kataloji CRM
// ============================================================
// GET    /api/menu          -> { menu: [...], kategori: [...] }
// POST   /api/menu          -> tambah menu
// PATCH  /api/menu          -> ubah menu (body wajib berisi id)
// DELETE /api/menu?id=...   -> hapus menu
//
// Bentuk respons SAMA dengan versi SQLite (src/lib/backend/sqlite/menu.ts).
// menu(id_menu, nama, harga, gambar_url, kategori_id, aktif),
// kategori_menu(id_kategori, nama, urutan).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

export async function handleGet() {
  const admin = getKlienAdmin();
  const [{ data: menu, error: eMenu }, { data: kategori, error: eKat }] = await Promise.all([
    admin.from("menu").select("id_menu, nama, harga, gambar_url, id_kategori, aktif").order("nama"),
    admin.from("kategori_menu").select("id_kategori, nama, urutan").order("urutan"),
  ]);
  if (eMenu) return NextResponse.json({ error: eMenu.message }, { status: 500 });
  if (eKat) return NextResponse.json({ error: eKat.message }, { status: 500 });
  return NextResponse.json({
    menu: (menu ?? []).map((r: Record<string, unknown>) => ({
      ...r, kategori_id: r.id_kategori,
    })),
    kategori: kategori ?? [],
  });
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
    id_kategori: typeof body.kategori_id === "string" && body.kategori_id ? body.kategori_id : null,
    gambar_url: typeof body.gambar_url === "string" && body.gambar_url ? body.gambar_url : null,
    aktif: !(body.aktif === false || body.aktif === 0),
  };
}

export async function handlePost(request: Request) {
  try {
    const data = bacaMasukan((await request.json()) as MasukanMenu);
    const admin = getKlienAdmin();
    const { data: dibuat, error } = await admin.from("menu").insert(data).select("id_menu").single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ id: dibuat.id_menu }, { status: 201 });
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
    const admin = getKlienAdmin();
    const { error } = await admin.from("menu").update(data).eq("id_menu", id);
    if (error) throw new Error(error.message);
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
  const admin = getKlienAdmin();
  const { error } = await admin.from("menu").delete().eq("id_menu", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
