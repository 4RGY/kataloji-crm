// ============================================================
// Route API Pencocokan Majoo, Kataloji CRM
// ============================================================
// GET  /api/pencocokan
//   Kembalikan daftar transaksi Majoo yang masih menunggu
//   pencocokan pelanggan (status_pencocokan = 'menunggu_pencocokan'),
//   plus daftar pelanggan yang berpotensi cocok (berdasarkan
//   nama/kode Majoo) untuk memudahkan admin memilih.
//
// POST /api/pencocokan
//   Body: { transaksi_id: string, pelanggan_id: string }
//   Hubungkan transaksi ke pelanggan. Trigger database
//   (trg_transaksi_pencocokan) akan menghitung dan menerbitkan
//   poin sesuai aturan periode, lalu menandai terhubung.
//   Hanya admin (dijaga wajibAdmin).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";
import { ambilSemua } from "@/lib/supabase/ambil-semua";

type BarisPending = {
  id_transaksi: string;
  external_ref: string | null;
  total: number;
  tanggal_majoo: string | null;
  kode_pelanggan_majoo: string | null;
  nama_pelanggan_majoo: string | null;
  metode_bayar: string | null;
  dibuat_pada: string;
};

type BarisPelangganKandidat = {
  id_pelanggan: string;
  nama: string;
  nomor_whatsapp: string;
  kode_majoo: string | null;
  poin: number;
};

/**
 * Handler pencocokan GET untuk backend Supabase (produksi).
 * Admin sudah dicek di dispatcher.
 */
export async function handleGet() {
  const admin = getKlienAdmin();

  const [pendek, pelanggan] = await Promise.all([
    ambilSemua<BarisPending>((dari, sampai) =>
      admin
        .from("transaksi")
        .select(
          "id_transaksi, external_ref, total, tanggal_majoo, kode_pelanggan_majoo, nama_pelanggan_majoo, metode_bayar, dibuat_pada",
        )
        .eq("status_pencocokan", "menunggu_pencocokan")
        .order("dibuat_pada", { ascending: false })
        .range(dari, sampai),
    ),
    ambilSemua<BarisPelangganKandidat>((dari, sampai) =>
      admin
        .from("pelanggan")
        .select("id_pelanggan, nama, nomor_whatsapp, kode_majoo, poin")
        .order("nama", { ascending: true })
        .range(dari, sampai),
    ),
  ]);

  if (pendek.error) {
    return NextResponse.json(
      { error: "Gagal memuat transaksi menunggu." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    menunggu: (pendek.data ?? []).map((r) => ({
      id: r.id_transaksi,
      external_ref: r.external_ref,
      total: r.total,
      tanggal_majoo: r.tanggal_majoo,
      kode_pelanggan_majoo: r.kode_pelanggan_majoo,
      nama_pelanggan_majoo: r.nama_pelanggan_majoo,
      metode_bayar: r.metode_bayar,
      created_at: r.dibuat_pada,
    })),
    pelanggan: (pelanggan.error ? [] : (pelanggan.data ?? [])).map((r) => ({
      id: r.id_pelanggan,
      nama: r.nama,
      whatsapp: r.nomor_whatsapp,
      kode_majoo: r.kode_majoo,
      poin: Number(r.poin) || 0,
    })),
  });
}

/**
 * Handler pencocokan POST untuk backend Supabase (produksi).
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

  const admin = getKlienAdmin();

  // Pastikan transaksinya masih menunggu (bukan sudah tertaut / anonim).
  const { data: trx } = await admin
    .from("transaksi")
    .select("id_transaksi, external_ref, status_pencocokan, total, kode_pelanggan_majoo, nama_pelanggan_majoo")
    .eq("id_transaksi", transaksi_id)
    .maybeSingle();

  if (!trx) {
    return NextResponse.json(
      { error: "Transaksi tidak ditemukan." },
      { status: 404 },
    );
  }
  if (trx.status_pencocokan === "terhubung") {
    return NextResponse.json(
      { error: "Transaksi sudah tertaut ke pelanggan lain." },
      { status: 409 },
    );
  }

  const { data: pel } = await admin
    .from("pelanggan")
    .select("id_pelanggan, nama")
    .eq("id_pelanggan", pelanggan_id)
    .maybeSingle();

  if (!pel) {
    return NextResponse.json(
      { error: "Pelanggan tidak ditemukan." },
      { status: 404 },
    );
  }

  // Set pelanggan_id. Trigger trg_transaksi_pencocokan (AFTER UPDATE)
  // otomatis menghitung poin, menerbitkan ke ledger, dan menandai
  // terhubung. Jangan hitung ulang di aplikasi: satu sumber kebenaran.
  const { error } = await admin
    .from("transaksi")
    .update({ id_pelanggan: pelanggan_id, status_pencocokan: "terhubung" })
    .eq("id_transaksi", transaksi_id);

  if (error) {
    return NextResponse.json(
      { error: "Gagal menghubungkan transaksi ke pelanggan." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    pelanggan: pel.nama,
    transaksi: trx.external_ref,
  });
}
