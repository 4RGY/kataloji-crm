// ============================================================
// Handler data Pelanggan (SQLite) — Kataloji CRM
// ============================================================
// GET    /api/pelanggan            -> { pelanggan, transaksi, arsipSiap }
// GET    /api/pelanggan?id=PLG-... -> { ledger } (30 baris terakhir)
// POST   /api/pelanggan            -> tambah pelanggan
// PATCH  /api/pelanggan            -> { id, aksi: "arsip"|"kembalikan", alasan? }
//
// Pemetaan skema SQLite ke nama API Supabase:
//   nomor_whatsapp -> whatsapp, tanggal_lahir -> tgl_lahir,
//   dibuat_pada -> created_at, saldo_poin -> poin,
//   nama_pencatat -> dicatat_oleh_nama
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/pelanggan.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb, nomorBerikutnya } from "@/lib/db";

export async function handleGet(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const cekWhatsapp = url.searchParams.get("cek_whatsapp");
  const cari = url.searchParams.get("cari");
  const db = getDb();

  // Dipakai halaman kasir untuk mencari pelanggan saat menautkan transaksi.
  if (cari) {
    const pola = `%${cari}%`;
    const kandidat = db
      .prepare(
        `SELECT s.id_pelanggan AS id, s.nama, s.nomor_whatsapp AS whatsapp, s.saldo_poin AS poin
         FROM saldo_pelanggan s
         WHERE s.nama LIKE ? OR s.nomor_whatsapp LIKE ?
         LIMIT 10`,
      )
      .all(pola, pola) as Record<string, unknown>[];
    return NextResponse.json({ kandidat });
  }

  // Dipakai halaman sebelum menyimpan: satu nomor WhatsApp = satu pelanggan.
  if (cekWhatsapp) {
    const kembar = db
      .prepare(`SELECT nama FROM pelanggan WHERE nomor_whatsapp = ? LIMIT 1`)
      .get(cekWhatsapp) as { nama: string } | undefined;
    if (kembar) {
      return NextResponse.json(
        { error: `Nomor WhatsApp sudah terdaftar atas nama ${kembar.nama}.` },
        { status: 409 },
      );
    }
    return NextResponse.json({ tersedia: true });
  }

  if (id) {
    const ledger = db
      .prepare(
        `SELECT id_ledger AS id, jenis AS tipe,
                CASE WHEN jumlah_poin > 0 THEN jumlah_poin ELSE 0 END AS poin_masuk,
                CASE WHEN jumlah_poin < 0 THEN -jumlah_poin ELSE 0 END AS poin_keluar,
                sisa_poin AS sisa, kedaluwarsa_pada, keterangan, dibuat_pada AS created_at
         FROM ledger_poin WHERE id_pelanggan = ?
         ORDER BY dibuat_pada DESC LIMIT 30`,
      )
      .all(id) as Record<string, unknown>[];
    return NextResponse.json({ ledger });
  }

  const pelanggan = db
    .prepare(
      `SELECT s.id_pelanggan AS id, s.nama, s.nomor_whatsapp AS whatsapp,
              p.tanggal_lahir AS tgl_lahir, s.saldo_poin AS poin,
              p.dibuat_pada AS created_at, s.diarsipkan_pada,
              p.alasan_arsip
       FROM saldo_pelanggan s
       JOIN pelanggan p ON p.id_pelanggan = s.id_pelanggan
       ORDER BY s.nama ASC`,
    )
    .all() as Record<string, unknown>[];

  const transaksi = db
    .prepare(
      `SELECT id_transaksi AS id, total, dibuat_pada AS created_at,
              id_pelanggan AS pelanggan_id, nama_pencatat AS dicatat_oleh_nama,
              external_ref
       FROM transaksi ORDER BY dibuat_pada DESC`,
    )
    .all() as Record<string, unknown>[];

  // Skema SQLite selalu punya kolom arsip.
  return NextResponse.json({ pelanggan, transaksi, arsipSiap: true });
}

type MasukanBaru = { nama?: unknown; whatsapp?: unknown; tgl_lahir?: unknown };

export async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as MasukanBaru;
    const nama = typeof body.nama === "string" ? body.nama.trim() : "";
    const whatsapp = typeof body.whatsapp === "string" ? body.whatsapp.trim() : "";
    const tglLahir = typeof body.tgl_lahir === "string" ? body.tgl_lahir : null;
    if (!nama) throw new Error("Nama pelanggan wajib diisi.");
    if (!whatsapp) throw new Error("Nomor WhatsApp wajib diisi.");

    const db = getDb();
    // Satu nomor WhatsApp = satu pelanggan (BR-CUS).
    const kembar = db
      .prepare(`SELECT nama FROM pelanggan WHERE nomor_whatsapp = ? LIMIT 1`)
      .get(whatsapp) as { nama: string } | undefined;
    if (kembar) {
      return NextResponse.json(
        { error: `Nomor WhatsApp sudah terdaftar atas nama ${kembar.nama}.` },
        { status: 409 },
      );
    }

    const id = nomorBerikutnya("pelanggan", "PLG");
    db.prepare(
      `INSERT INTO pelanggan (id_pelanggan, nama, nomor_whatsapp, tanggal_lahir)
       VALUES (?, ?, ?, ?)`,
    ).run(id, nama, whatsapp, tglLahir);

    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal menyimpan pelanggan." },
      { status: 400 },
    );
  }
}

type MasukanArsip = { id?: unknown; aksi?: unknown; alasan?: unknown };

export async function handlePatch(request: Request) {
  try {
    const body = (await request.json()) as MasukanArsip;
    const id = typeof body.id === "string" ? body.id : "";
    const aksi = typeof body.aksi === "string" ? body.aksi : "";
    const alasan = typeof body.alasan === "string" && body.alasan.trim() ? body.alasan.trim() : null;
    if (!id) throw new Error("id pelanggan wajib dikirim.");
    if (aksi !== "arsip" && aksi !== "kembalikan") {
      throw new Error(`Aksi tidak dikenal: "${aksi}".`);
    }

    const db = getDb();
    const hasil =
      aksi === "arsip"
        ? db
            .prepare(
              `UPDATE pelanggan SET diarsipkan_pada = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
                      alasan_arsip = ? WHERE id_pelanggan = ?`,
            )
            .run(alasan, id)
        : db
            .prepare(
              `UPDATE pelanggan SET diarsipkan_pada = NULL, diarsipkan_oleh = NULL,
                      alasan_arsip = NULL WHERE id_pelanggan = ?`,
            )
            .run(id);

    if (hasil.changes === 0) {
      return NextResponse.json({ error: "Pelanggan tidak ditemukan." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mengubah status pelanggan." },
      { status: 400 },
    );
  }
}
