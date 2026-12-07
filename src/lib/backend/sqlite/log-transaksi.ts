// ============================================================
// Route API Log Transaksi, Kataloji CRM
// ============================================================
// GET /api/log-transaksi
//   Daftar seluruh transaksi (log), paling baru di depan, dengan join
//   nama pelanggan. Opsi filter via query string:
//     cari    - teks bebas: nomor struk, kode & nama pelanggan Majoo,
//               atau nama pelanggan CRM
//     source  - crm_manual | majoo_import | majoo_parallel | csv_import
//     status  - status_pencocokan: terhubung | menunggu_pencocokan | anonim
//     dari    - batas bawah tanggal_majoo (YYYY-MM-DD)
//     sampai  - batas atas tanggal_majoo (YYYY-MM-DD)
//
// GET /api/log-transaksi?detail=<transaksi_id>
//   Detail satu transaksi + jejak poinnya di buku poin (ledger_poin).
//
// Hanya admin (dijaga wajibAdmin, tetap Supabase). Sumber data kini SQLite.
// ============================================================

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { sumberDikenal } from "@/lib/sumber";

const STATUS_VALID = [
  "terhubung",
  "menunggu_pencocokan",
  "anonim",
] as const;

/** Tanggal filter: harus YYYY-MM-DD yang benar, atau kosong (tanpa filter). */
function tanggalValid(iso: string | null | undefined): boolean {
  if (!iso) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso));
}

type BarisTransaksiLog = {
  id: string;
  pelanggan_id: string | null;
  total: number;
  diskon: number;
  poin_dipakai: number;
  poin_didapat: number;
  items: unknown[];
  external_ref: string | null;
  created_at: string;
  source: string | null;
  dicatat_oleh: string | null;
  dicatat_oleh_nama: string | null;
  dicatat_pada: string | null;
  metode_bayar: string | null;
  kode_pelanggan_majoo: string | null;
  nama_pelanggan_majoo: string | null;
  status_pencocokan: string | null;
  tanggal_majoo: string | null;
  pelanggan: {
    nama: string;
    whatsapp: string;
    kode_majoo: string | null;
    poin: number;
  } | null;
};

type BarisSqlite = {
  id_transaksi: string;
  id_pelanggan: string | null;
  total: number;
  diskon: number;
  potongan_poin: number;
  items: string;
  external_ref: string | null;
  dibuat_pada: string;
  sumber: string | null;
  id_pencatat: string | null;
  nama_pencatat: string | null;
  dicatat_pada: string | null;
  metode_bayar: string | null;
  kode_pelanggan_majoo: string | null;
  nama_pelanggan_majoo: string | null;
  status_pencocokan: string | null;
  tanggal_majoo: string | null;
  plg_nama: string | null;
  plg_wa: string | null;
  plg_kode_majoo: string | null;
  saldo_poin: number | null;
};

/**
 * Karena skema SQLite membuang kolom cache poin (poin_didapat/poin_dipakai),
 * keduanya dihitung dari ledger_poin. poin_dipakai = SUM(-jumlah_poin tukar),
 * poin_didapat = SUM(jumlah_poin masuk) per transaksi.
 */
function petakanBaris(r: BarisSqlite): BarisTransaksiLog {
  let items: unknown[] = [];
  try {
    const parsed = JSON.parse(r.items ?? "[]");
    if (Array.isArray(parsed)) items = parsed;
  } catch {
    items = [];
  }
  return {
    id: r.id_transaksi,
    pelanggan_id: r.id_pelanggan,
    total: r.total,
    diskon: r.diskon,
    poin_dipakai: 0,
    poin_didapat: 0,
    items,
    external_ref: r.external_ref,
    created_at: r.dibuat_pada,
    source: r.sumber,
    dicatat_oleh: r.id_pencatat,
    dicatat_oleh_nama: r.nama_pencatat,
    dicatat_pada: r.dicatat_pada,
    metode_bayar: r.metode_bayar,
    kode_pelanggan_majoo: r.kode_pelanggan_majoo,
    nama_pelanggan_majoo: r.nama_pelanggan_majoo,
    status_pencocokan: r.status_pencocokan,
    tanggal_majoo: r.tanggal_majoo,
    pelanggan: r.plg_nama
      ? {
          nama: r.plg_nama,
          whatsapp: r.plg_wa ?? "",
          kode_majoo: r.plg_kode_majoo,
          poin: Number(r.saldo_poin) || 0,
        }
      : null,
  };
}

/** Hitung poin didapat/dipakai per transaksi dari ledger_poin. */
function poinPerTransaksi(db: ReturnType<typeof getDb>, ids: string[]): Map<string, { dipakai: number; didapat: number }> {
  const peta = new Map<string, { dipakai: number; didapat: number }>();
  if (ids.length === 0) return peta;
  const placeholder = ids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT id_transaksi,
              SUM(CASE WHEN jenis = 'masuk' THEN jumlah_poin ELSE 0 END) AS didapat,
              SUM(CASE WHEN jenis = 'tukar' THEN -jumlah_poin ELSE 0 END) AS dipakai
       FROM ledger_poin
       WHERE id_transaksi IN (${placeholder})
       GROUP BY id_transaksi`,
    )
    .all(...ids) as { id_transaksi: string; didapat: number; dipakai: number }[];
  for (const r of rows) {
    peta.set(r.id_transaksi, {
      didapat: Number(r.didapat) || 0,
      dipakai: Number(r.dipakai) || 0,
    });
  }
  return peta;
}

/**
 * Handler log-transaksi untuk backend SQLite (lokal dev).
 * Dipanggil oleh dispatcher di src/app/api/log-transaksi/route.ts.
 */
export async function handleGet(request: Request) {
  const db = getDb();
  const param = new URL(request.url).searchParams;
  const detailId = param.get("detail");

  // ---------- Rincian satu transaksi + buku poinnya ----------
  if (detailId) {
    const trx = db
      .prepare(
        `SELECT t.*, p.nama AS plg_nama, p.nomor_whatsapp AS plg_wa,
                p.kode_majoo AS plg_kode_majoo,
                sp.saldo_poin AS saldo_poin
         FROM transaksi t
         LEFT JOIN pelanggan p ON p.id_pelanggan = t.id_pelanggan
         LEFT JOIN saldo_pelanggan sp ON sp.id_pelanggan = t.id_pelanggan
         WHERE t.id_transaksi = ?`,
      )
      .get(detailId) as BarisSqlite | undefined;
    if (!trx) {
      return NextResponse.json({ error: "Transaksi tidak ditemukan." }, { status: 404 });
    }

    const ledger = db
      .prepare(
        `SELECT * FROM ledger_poin WHERE id_transaksi = ? ORDER BY dibuat_pada ASC`,
      )
      .all(detailId);

    const peta = poinPerTransaksi(db, [detailId]);
    const dipetakan = petakanBaris(trx);
    dipetakan.poin_didapat = peta.get(detailId)?.didapat ?? 0;
    dipetakan.poin_dipakai = peta.get(detailId)?.dipakai ?? 0;

    return NextResponse.json({
      transaksi: dipetakan,
      ledger,
    });
  }

  // ---------- Daftar log dengan filter ----------
  const cari = (param.get("cari") ?? "").trim();
  const source = param.get("source") ?? "";
  const status = param.get("status") ?? "";
  const dari = param.get("dari") ?? "";
  const sampai = param.get("sampai") ?? "";

  if (source && !sumberDikenal(source)) {
    return NextResponse.json({ error: "Filter source tidak dikenali." }, { status: 400 });
  }
  if (status && !STATUS_VALID.includes(status as (typeof STATUS_VALID)[number])) {
    return NextResponse.json({ error: "Filter status tidak dikenali." }, { status: 400 });
  }
  if (!tanggalValid(dari) || !tanggalValid(sampai)) {
    return NextResponse.json(
      { error: "Filter tanggal tidak valid (format YYYY-MM-DD)." },
      { status: 400 },
    );
  }

  // Filter sumber/status/tanggal di SQL; pencarian teks bebas di sisi server
  // (lintas tabel, sama seperti pendekatan lokal sebelumnya).
  const rows = db
    .prepare(
      `SELECT t.id_transaksi, t.id_pelanggan, t.total, t.diskon, t.potongan_poin,
              t.items, t.external_ref, t.dibuat_pada, t.sumber, t.id_pencatat,
              t.nama_pencatat, t.dicatat_pada, t.metode_bayar,
              t.kode_pelanggan_majoo, t.nama_pelanggan_majoo,
              t.status_pencocokan, t.tanggal_majoo,
              p.nama AS plg_nama, p.nomor_whatsapp AS plg_wa,
              p.kode_majoo AS plg_kode_majoo,
              sp.saldo_poin AS saldo_poin
       FROM transaksi t
       LEFT JOIN pelanggan p ON p.id_pelanggan = t.id_pelanggan
       LEFT JOIN saldo_pelanggan sp ON sp.id_pelanggan = t.id_pelanggan
       WHERE (? = '' OR t.sumber = ?)
         AND (? = '' OR t.status_pencocokan = ?)
         AND (? = '' OR t.tanggal_majoo >= ?)
         AND (? = '' OR t.tanggal_majoo <= ?)
       ORDER BY t.dibuat_pada DESC`,
    )
    .all(source, source, status, status, dari, dari, sampai, sampai) as BarisSqlite[];

  let hasil = rows.map(petakanBaris);
  // Lengkapi poin didapat/dipakai dari ledger untuk seluruh transaksi hasil.
  const peta = poinPerTransaksi(db, hasil.map((h) => h.id));
  hasil = hasil.map((h) => ({
    ...h,
    poin_didapat: peta.get(h.id)?.didapat ?? 0,
    poin_dipakai: peta.get(h.id)?.dipakai ?? 0,
  }));
  if (cari) {
    const k = cari.toLowerCase();
    hasil = hasil.filter((t) =>
      [
        t.external_ref,
        t.kode_pelanggan_majoo,
        t.nama_pelanggan_majoo,
        t.pelanggan?.nama,
      ].some((nilai) => nilai && nilai.toLowerCase().includes(k)),
    );
  }

  return NextResponse.json({
    transaksi: hasil,
    total: hasil.length,
    terpotong: false,
  });
}
