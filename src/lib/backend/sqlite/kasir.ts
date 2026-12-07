// ============================================================
// Handler data Kasir/POS (SQLite) — Kataloji CRM
// ============================================================
// GET  /api/kasir        -> { menu, kategori, promo, pengaturan, riwayat, kasKecilHariIni }
// GET  /api/kasir?detail=<id> -> { detail, items, pengaturan }
// POST /api/kasir        -> { aksi: "transaksi" | "kas_kecil" | "pelanggan", ... }
//
// Pemetaan skema SQLite ke nama API Supabase:
//   id_menu/id_kategori/id_promo -> id, id_kategori -> kategori_id,
//   pengaturan.kunci/nilai -> key/value, items JSON tetap JSON,
//   id_transaksi -> id, dibuat_pada -> created_at,
//   id_pelanggan -> pelanggan_id (nama diambil lewat join).
//
// Bentuk respons SAMA dengan versi Supabase
// (src/lib/backend/supabase/kasir.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getDb, nomorBerikutnya, waktuSekarang } from "@/lib/db";

const KUNCI_STRUK = [
  "struk_nama",
  "struk_alamat",
  "struk_wifi_nama",
  "struk_wifi_pass",
  "struk_instagram",
  "struk_footer",
];

export async function handleGet(request: Request) {
  const url = new URL(request.url);
  const detailId = url.searchParams.get("detail");
  const db = getDb();

  if (detailId) {
    const detail = db
      .prepare(
        `SELECT subtotal, diskon, ppn, biaya_layanan, potongan_poin AS poin_dipakai,
                COALESCE((SELECT SUM(l.jumlah_poin) FROM ledger_poin l
                          WHERE l.id_transaksi = t.id_transaksi AND l.jumlah_poin > 0), 0) AS poin_didapat,
                jumlah_bayar, kembalian
         FROM transaksi t WHERE id_transaksi = ?`,
      )
      .get(detailId) as Record<string, unknown> | undefined;

    const baris = db
      .prepare(`SELECT items FROM transaksi WHERE id_transaksi = ?`)
      .get(detailId) as { items: string } | undefined;
    let items: unknown[] = [];
    try {
      const parsed = JSON.parse(baris?.items ?? "[]");
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }

    const pengaturan = db
      .prepare(
        `SELECT kunci AS key, nilai AS value FROM pengaturan WHERE kunci IN (${KUNCI_STRUK.map(() => "?").join(",")})`,
      )
      .all(...KUNCI_STRUK) as Record<string, unknown>[];

    return NextResponse.json({ detail: detail ?? null, items, pengaturan });
  }

  const menu = db
    .prepare(
      `SELECT id_menu AS id, nama, harga, id_kategori AS kategori_id, gambar_url
       FROM menu WHERE aktif = 1 ORDER BY nama`,
    )
    .all() as Record<string, unknown>[];

  const kategori = db
    .prepare(`SELECT id_kategori AS id, nama, urutan FROM menu_kategori ORDER BY urutan`)
    .all() as Record<string, unknown>[];

  const promo = db
    .prepare(
      `SELECT id_promo AS id, nama, tipe, nilai, syarat_min
       FROM promo WHERE aktif = 1 ORDER BY nama`,
    )
    .all() as Record<string, unknown>[];

  const pengaturan = db
    .prepare(
      `SELECT kunci AS key, nilai AS value FROM pengaturan
       WHERE kunci IN ('ppn_persen', 'biaya_layanan_persen')`,
    )
    .all() as Record<string, unknown>[];

  // 30 transaksi terakhir; nama pelanggan di-join seperti Supabase.
  const riwayat = db
    .prepare(
      `SELECT t.id_transaksi AS id, t.total, t.no_nota, t.metode_bayar,
              t.dibuat_pada AS created_at, t.items,
              CASE WHEN p.nama IS NULL THEN NULL ELSE json_object('nama', p.nama) END AS pelanggan
       FROM transaksi t LEFT JOIN pelanggan p ON p.id_pelanggan = t.id_pelanggan
       ORDER BY t.dibuat_pada DESC LIMIT 30`,
    )
    .all() as Record<string, unknown>[];

  const awalHari = new Date();
  awalHari.setHours(0, 0, 0, 0);
  // kas_kecil belum ada di skema SQLite -> 0, bukan angka karangan.
  let kasKecilHariIni = 0;
  try {
    const kas = db
      .prepare(`SELECT nominal FROM kas_kecil WHERE dibuat_pada >= ?`)
      .all(awalHari.toISOString()) as { nominal: number }[];
    kasKecilHariIni = kas.reduce((a, r) => a + (Number(r.nominal) || 0), 0);
  } catch {
    kasKecilHariIni = 0;
  }

  return NextResponse.json({
    menu,
    kategori,
    promo,
    pengaturan,
    riwayat: riwayat.map((r) => ({
      ...r,
      items: (() => {
        try {
          return JSON.parse(String(r.items ?? "[]"));
        } catch {
          return [];
        }
      })(),
      pelanggan: r.pelanggan ?? null,
    })),
    kasKecilHariIni,
  });
}

type ItemMasukan = {
  menu_id?: string | null;
  nama?: string;
  qty?: number;
  harga_satuan?: number;
  subtotal?: number;
  catatan?: string | null;
};

type MasukanKasir = {
  aksi?: unknown;
  pelanggan_id?: string | null;
  subtotal?: number;
  diskon?: number;
  ppn?: number;
  biaya_layanan?: number;
  total?: number;
  poin_dipakai?: number;
  metode_bayar?: string;
  jumlah_bayar?: number;
  kembalian?: number;
  items?: ItemMasukan[];
  dicatat_oleh?: string | null;
  dicatat_oleh_nama?: string | null;
  // kas kecil
  nominal?: number;
  kategori?: string;
  keterangan?: string;
  // pelanggan baru
  nama?: string;
  whatsapp?: string;
  tgl_lahir?: string | null;
};

export async function handlePost(request: Request) {
  const db = getDb();
  try {
    const body = (await request.json()) as MasukanKasir;
    const aksi = typeof body.aksi === "string" ? body.aksi : "";

    if (aksi === "pelanggan") {
      const nama = (body.nama ?? "").trim();
      const whatsapp = (body.whatsapp ?? "").trim();
      if (!nama || !whatsapp) throw new Error("Nama dan WhatsApp wajib diisi.");
      const id = nomorBerikutnya("pelanggan", "PLG");
      db.prepare(
        `INSERT INTO pelanggan (id_pelanggan, nama, nomor_whatsapp, tanggal_lahir)
         VALUES (?, ?, ?, ?)`,
      ).run(id, nama, whatsapp, body.tgl_lahir || null);
      const saldo = db
        .prepare(`SELECT saldo_poin FROM saldo_pelanggan WHERE id_pelanggan = ?`)
        .get(id) as { saldo_poin: number } | undefined;
      return NextResponse.json(
        { pelanggan: { id, nama, whatsapp, poin: Number(saldo?.saldo_poin) || 0 } },
        { status: 201 },
      );
    }

    if (aksi === "kas_kecil") {
      // Tabel kas_kecil belum ada di skema SQLite (hanya di Supabase).
      // Ditolak jujur, bukan dicatat palsu ke tempat lain.
      return NextResponse.json(
        { error: "Kas kecil belum didukung di backend SQLite." },
        { status: 501 },
      );
    }

    if (aksi === "transaksi") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) throw new Error("Keranjang kosong.");
      const total = Math.round(Number(body.total) || 0);
      if (total < 0) throw new Error("Total tidak boleh minus.");

      const id = nomorBerikutnya("transaksi", "TRX");
      const tanggal = new Date();
      const kunci = `${String(tanggal.getFullYear()).slice(2)}${String(tanggal.getMonth() + 1).padStart(2, "0")}${String(tanggal.getDate()).padStart(2, "0")}`;
      const urut = id.split("-")[1] ?? "0000";
      const noNota = `KTL/${kunci}/${urut}`;

      // Poin yang dipakai/didapat dicatat di ledger agar saldo pelanggan turunan
      // view tetap konsisten (SQLite tidak menyimpan kolom cache poin).
      db.transaction(() => {
        db.prepare(
          `INSERT INTO transaksi (id_transaksi, no_nota, id_pelanggan, subtotal, diskon, ppn,
                                 biaya_layanan, potongan_poin, total, jumlah_bayar, kembalian,
                                 metode_bayar, items, sumber, id_pencatat, nama_pencatat, dicatat_pada)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'crm_pos', ?, ?, ?)`,
        ).run(
          id,
          noNota,
          body.pelanggan_id ?? null,
          Math.round(Number(body.subtotal) || 0),
          Math.round(Number(body.diskon) || 0),
          Math.round(Number(body.ppn) || 0),
          Math.round(Number(body.biaya_layanan) || 0),
          Math.round(Number(body.poin_dipakai) || 0),
          total,
          Math.round(Number(body.jumlah_bayar) || 0),
          Math.round(Number(body.kembalian) || 0),
          body.metode_bayar ?? "tunai",
          JSON.stringify(items),
          body.dicatat_oleh ?? null,
          body.dicatat_oleh_nama ?? null,
          waktuSekarang(),
        );

        if (body.pelanggan_id && Number(body.poin_dipakai) > 0) {
          const idLedger = nomorBerikutnya("ledger", "LDG");
          db.prepare(
            `INSERT INTO ledger_poin (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin,
                                      sisa_poin, keterangan)
             VALUES (?, ?, ?, 'tukar', ?, 0, 'Penukaran poin di kasir')`,
          ).run(idLedger, body.pelanggan_id, id, -Math.abs(Math.round(Number(body.poin_dipakai) || 0)));
        }
      })();

      const poinDidapat = db
        .prepare(
          `SELECT COALESCE(SUM(jumlah_poin), 0) AS n FROM ledger_poin
           WHERE id_transaksi = ? AND jumlah_poin > 0`,
        )
        .get(id) as { n: number };

      return NextResponse.json(
        { transaksi: { id, no_nota: noNota, poin_didapat: Number(poinDidapat.n) || 0 } },
        { status: 201 },
      );
    }

    throw new Error(`Aksi tidak dikenal: "${aksi}".`);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memproses permintaan kasir." },
      { status: 400 },
    );
  }
}
