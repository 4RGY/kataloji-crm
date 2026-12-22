// ============================================================
// Handler data Kasir/POS (SQLite) — Kataloji CRM
// ============================================================
// GET  /api/kasir        -> { menu, kategori, promo, pengaturan, riwayat }
// GET  /api/kasir?detail=<id> -> { detail, items, pengaturan }
// POST /api/kasir        -> { aksi: "transaksi" | "pelanggan", ... }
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
import { tukarPoin, terbitkanPoinCocok } from "@/lib/db/poin";
import { hitungTransaksi } from "@/lib/validasi-transaksi";

const KUNCI_STRUK = [
  "struk_nama",
  "struk_alamat",
  "struk_wifi_nama",
  "struk_wifi_pass",
  "struk_instagram",
  "struk_footer",
];

/** Rapiin nomor WhatsApp ke bentuk kanonik (angka saja, awalan 62). */
function normalisasiWhatsapp(no: string): string {
  let d = no.replace(/\D/g, "");
  if (d.startsWith("0")) d = "62" + d.slice(1);
  else if (d.startsWith("8")) d = "62" + d;
  else if (d.startsWith("620")) d = "62" + d.slice(3);
  return d;
}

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
  external_ref?: string | null;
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
      const whatsappRaw = (body.whatsapp ?? "").trim();
      if (!nama || !whatsappRaw) throw new Error("Nama dan WhatsApp wajib diisi.");

      const whatsapp = normalisasiWhatsapp(whatsappRaw);
      if (!whatsapp.startsWith("62") || whatsapp.length < 11 || whatsapp.length > 15) {
        throw new Error("Nomor WhatsApp tidak valid (11 sampai 15 angka, berawalan 62).");
      }

      // Satu nomor WhatsApp = satu pelanggan. Cek duplikat sebelum insert.
      const kembar = db
        .prepare(`SELECT id_pelanggan, nama FROM pelanggan WHERE nomor_whatsapp = ? LIMIT 1`)
        .get(whatsapp) as { id_pelanggan: string; nama: string } | undefined;
      if (kembar) {
        throw new Error(`Nomor WhatsApp sudah terdaftar atas nama ${kembar.nama}.`);
      }

      const id = nomorBerikutnya("pelanggan", "PLG");
      db.prepare(
        `INSERT INTO pelanggan (id_pelanggan, nama, nomor_whatsapp, tanggal_lahir)
         VALUES (?, ?, ?, ?)`,
      ).run(id, nama, whatsapp, body.tgl_lahir || null);
      const saldo = db
        .prepare(`SELECT saldo_poin FROM saldo_pelanggan WHERE id_pelanggan = ?`)
        .get(id) as { saldo_poin: number } | undefined;
      return NextResponse.json(
        {
          pelanggan: {
            id,
            nama,
            whatsapp,
            poin: Number(saldo?.saldo_poin) || 0,
          },
        },
        { status: 201 },
      );
    }

    if (aksi === "transaksi") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) throw new Error("Keranjang kosong.");

      // Angka dihitung ulang di server (sama seperti backend Supabase):
      // subtotal dari item, total dari komponennya, potongan poin, pembayaran.
      const angka = hitungTransaksi(body, {
        subtotalDikirim: body.subtotal,
        totalDikirim: body.total,
      });
      const total = angka.total;

      const poinDipakai = angka.poinDipakai;

      const id = nomorBerikutnya("transaksi", "TRX");
      const tanggal = new Date();
      const kunci = `${String(tanggal.getFullYear()).slice(2)}${String(tanggal.getMonth() + 1).padStart(2, "0")}${String(tanggal.getDate()).padStart(2, "0")}`;
      const urut = id.split("-")[1] ?? "0000";
      const noNota = `KTL/${kunci}/${urut}`;

      db.transaction(() => {
        // Tukar dulu, baru catat earn (supaya poin baru tak ikut terpakai di
        // transaksi yang sama). Replikasi BR-TRX-05.
        if (body.pelanggan_id && poinDipakai > 0) {
          const hasil = tukarPoin(body.pelanggan_id, poinDipakai, id);
          if (!hasil.ok) throw new Error(hasil.pesan ?? "Poin pelanggan tidak cukup.");
        }

        db.prepare(
          `INSERT INTO transaksi (id_transaksi, no_nota, external_ref, id_pelanggan, subtotal, diskon, ppn,
                                 biaya_layanan, potongan_poin, total, jumlah_bayar, kembalian,
                                 metode_bayar, items, sumber, id_pencatat, nama_pencatat, dicatat_pada)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'crm_pos', ?, ?, ?)`,
        ).run(
          id,
          noNota,
          body.external_ref ?? null,
          body.pelanggan_id ?? null,
          angka.subtotal,
          angka.diskon,
          angka.ppn,
          angka.biayaLayanan,
          poinDipakai,
          total,
          angka.jumlahBayar,
          angka.kembalian,
          body.metode_bayar ?? "tunai",
          JSON.stringify(items),
          body.dicatat_oleh ?? null,
          body.dicatat_oleh_nama ?? null,
          waktuSekarang(),
        );

        // Emit poin earn dari total setelah diskon (BR-TRX-05).
        if (body.pelanggan_id) {
          terbitkanPoinCocok(id, body.pelanggan_id);
        }
      })();

      const poinDidapat = db
        .prepare(
          `SELECT COALESCE(SUM(jumlah_poin), 0) AS n FROM ledger_poin
           WHERE id_transaksi = ? AND jumlah_poin > 0`,
        )
        .get(id) as { n: number };

      return NextResponse.json(
        {
          transaksi: {
            id,
            no_nota: noNota,
            poin_dipakai: poinDipakai,
            potongan_poin: poinDipakai,
            poin_didapat: Number(poinDidapat.n) || 0,
          },
        },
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
