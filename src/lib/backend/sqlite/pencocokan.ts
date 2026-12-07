// ============================================================
// Route API Pencocokan Majoo, Kataloji CRM
// ============================================================
// GET  /api/pencocokan
//   Daftar transaksi Majoo yang menunggu pencocokan pelanggan
//   (status_pencocokan = 'menunggu_pencocokan') + daftar pelanggan
//   kandidat (nama/kode Majoo).
//
// POST /api/pencocokan
//   Body: { transaksi_id, pelanggan_id }
//   Hubungkan transaksi ke pelanggan, lalu terbitkan poin (meniru
//   trigger trg_transaksi_pencokan Supabase lewat terbitkanPoinCocok).
//   Hanya admin (wajibAdmin, tetap Supabase). Sumber data kini SQLite.
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { terbitkanPoinCocok } from "@/lib/db/poin";

type BarisPending = {
  id: string;
  external_ref: string | null;
  total: number;
  tanggal_majoo: string | null;
  kode_pelanggan_majoo: string | null;
  nama_pelanggan_majoo: string | null;
  metode_bayar: string | null;
  created_at: string;
};

type BarisPelangganKandidat = {
  id: string;
  nama: string;
  whatsapp: string;
  kode_majoo: string | null;
  poin: number;
};

/**
 * Handler pencocokan GET untuk backend SQLite (lokal dev).
 * Admin sudah dicek di dispatcher.
 */
export async function handleGet() {
  const db = getDb();

  const menunggu = db
    .prepare(
      `SELECT id_transaksi AS id, external_ref, total, tanggal_majoo,
              kode_pelanggan_majoo, nama_pelanggan_majoo, metode_bayar,
              dibuat_pada AS created_at
       FROM transaksi
       WHERE status_pencocokan = 'menunggu_pencocokan'
       ORDER BY dibuat_pada DESC`,
    )
    .all() as BarisPending[];

  const pelanggan = db
    .prepare(
      `SELECT p.id_pelanggan AS id, p.nama, p.nomor_whatsapp AS whatsapp,
              p.kode_majoo, sp.saldo_poin AS poin
       FROM pelanggan p
       LEFT JOIN saldo_pelanggan sp ON sp.id_pelanggan = p.id_pelanggan
       ORDER BY p.nama ASC`,
    )
    .all() as BarisPelangganKandidat[];

  return NextResponse.json({
    menunggu,
    pelanggan: pelanggan.map((p) => ({ ...p, poin: Number(p.poin) || 0 })),
  });
}

/**
 * Handler pencocokan POST untuk backend SQLite (lokal dev).
 * Admin sudah dicek di dispatcher.
 */
export async function handlePost(request: Request) {
  let body: { transaksi_id?: string; pelanggan_id?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body harus JSON valid." }, { status: 400 });
  }

  const { transaksi_id, pelanggan_id } = body;
  if (!transaksi_id || !pelanggan_id) {
    return NextResponse.json(
      { error: "transaksi_id dan pelanggan_id wajib diisi." },
      { status: 400 },
    );
  }

  const db = getDb();

  const trx = db
    .prepare(
      `SELECT id_transaksi, external_ref, status_pencocokan, total,
              kode_pelanggan_majoo, nama_pelanggan_majoo
       FROM transaksi WHERE id_transaksi = ?`,
    )
    .get(transaksi_id) as
    | { id_transaksi: string; external_ref: string | null; status_pencocokan: string; total: number; kode_pelanggan_majoo: string | null; nama_pelanggan_majoo: string | null }
    | undefined;
  if (!trx) {
    return NextResponse.json({ error: "Transaksi tidak ditemukan." }, { status: 404 });
  }
  if (trx.status_pencocokan === "terhubung") {
    return NextResponse.json({ error: "Transaksi sudah tertaut ke pelanggan lain." }, { status: 409 });
  }

  const pel = db
    .prepare(`SELECT id_pelanggan, nama FROM pelanggan WHERE id_pelanggan = ?`)
    .get(pelanggan_id) as { id_pelanggan: string; nama: string } | undefined;
  if (!pel) {
    return NextResponse.json({ error: "Pelanggan tidak ditemukan." }, { status: 404 });
  }

  // Set pelanggan + status, lalu terbitkan poin (setara trigger Supabase).
  const jalankan = db.transaction(() => {
    db.prepare(
      `UPDATE transaksi SET pelanggan_id = ?, status_pencocokan = 'terhubung'
       WHERE id_transaksi = ?`,
    ).run(pelanggan_id, transaksi_id);
    terbitkanPoinCocok(transaksi_id, pelanggan_id);
  });
  jalankan();

  return NextResponse.json({
    ok: true,
    pelanggan: pel.nama,
    transaksi: trx.external_ref,
  });
}
