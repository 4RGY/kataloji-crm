// ============================================================
// Handler data Campaign (SQLite) — Kataloji CRM
// ============================================================
// GET  /api/campaign -> { pelanggan, transaksi, ledger, terkirim, tabelSiap }
// POST /api/campaign -> catat pengiriman campaign
//
// Pemetaan skema SQLite ke nama API Supabase:
//   tanggal_lahir -> tgl_lahir, dibuat_pada -> created_at,
//   jenis "masuk"/"tukar" -> tipe, jumlah_poin -> sisa (sisa_poin),
//   kampanye_kirim: id_pelanggan/dikirim_pada -> pelanggan_id/dikirim_pada
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/campaign.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb, nomorBerikutnya } from "@/lib/db";

export async function handleGet() {
  const db = getDb();

  const pelanggan = db
    .prepare(
      `SELECT id_pelanggan AS id, nama, nomor_whatsapp AS whatsapp, tanggal_lahir AS tgl_lahir
       FROM pelanggan WHERE diarsipkan_pada IS NULL ORDER BY dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  const transaksi = db
    .prepare(
      `SELECT id_pelanggan AS pelanggan_id, dibuat_pada AS created_at
       FROM transaksi ORDER BY dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  const ledger = db
    .prepare(
      `SELECT id_pelanggan AS pelanggan_id, jenis AS tipe, sisa_poin AS sisa, kedaluwarsa_pada
       FROM ledger_poin ORDER BY dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  // Tabel kampanye_kirim mungkin belum terpasang di DB lama. Halaman tetap
  // berguna tanpa itu, hanya kehilangan tanda "sudah dikirim".
  let terkirim: Record<string, unknown>[] = [];
  let tabelSiap = true;
  try {
    terkirim = db
      .prepare(
        `SELECT id_pelanggan AS pelanggan_id, segmen, dikirim_pada
         FROM kampanye_kirim ORDER BY dikirim_pada DESC`,
      )
      .all() as Record<string, unknown>[];
  } catch {
    tabelSiap = false;
    terkirim = [];
  }

  return NextResponse.json({ pelanggan, transaksi, ledger, terkirim, tabelSiap });
}

type MasukanKirim = {
  pelanggan_id?: unknown;
  segmen?: unknown;
  pesan?: unknown;
  dikirim_oleh?: unknown;
};

export async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as MasukanKirim;
    const pelangganId = typeof body.pelanggan_id === "string" ? body.pelanggan_id : "";
    const segmen = typeof body.segmen === "string" ? body.segmen : "";
    const pesan = typeof body.pesan === "string" ? body.pesan : "";
    const pengirim = typeof body.dikirim_oleh === "string" ? body.dikirim_oleh : null;
    if (!pelangganId || !segmen || !pesan) {
      throw new Error("pelanggan_id, segmen, dan pesan wajib dikirim.");
    }

    const db = getDb();
    const id = nomorBerikutnya("kampanye", "KMP");
    // Nama pengirim diambil dari tabel pengguna bila ada.
    const barisPengirim = pengirim
      ? (db.prepare(`SELECT nama FROM pengguna WHERE id_pengguna = ?`).get(pengirim) as
          | { nama: string }
          | undefined)
      : undefined;

    db.prepare(
      `INSERT INTO kampanye_kirim (id_kampanye, id_pelanggan, segmen, pesan, id_pengirim, nama_pengirim)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, pelangganId, segmen, pesan, pengirim, barisPengirim?.nama ?? null);

    const tercatat = db
      .prepare(
        `SELECT id_pelanggan AS pelanggan_id, segmen, dikirim_pada
         FROM kampanye_kirim WHERE id_kampanye = ?`,
      )
      .get(id) as Record<string, unknown>;

    return NextResponse.json({ ok: true, kiriman: tercatat }, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mencatat pengiriman campaign." },
      { status: 400 },
    );
  }
}
