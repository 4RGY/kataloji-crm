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
//   Detail satu transaksi + jejak poinnya di buku poin (point_ledger).
//
// Hanya admin (dijaga wajibAdmin). Filter diterapkan langsung pada query
// berhalaman: PostgREST menjalankan klausa WHERE sebelum range(), sehingga
// urutan created_at tetap stabil untuk setiap halaman ambilSemua.
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";
import { ambilSemua } from "@/lib/supabase/ambil-semua";
import { sumberDikenal } from "@/lib/sumber";

const STATUS_VALID = [
  "terhubung",
  "menunggu_pencocokan",
  "anonim",
] as const;

/** Tanggal filter: harusYYYY-MM-DD yang benar, atau kosong (tanpa filter). */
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
    id: string;
    nama: string;
    whatsapp: string;
    kode_majoo: string | null;
    poin: number;
  } | null;
};

/**
 * Petakan baris mentah `transaksi` dari DB ke bentuk yang dibaca halaman.
 *
 * Live schema memakai nama Indonesia (sumber, id_pelanggan, id_pencatat,
 * dibuat_pada, nomor_whatsapp) sedangkan halaman Log Transaksi membaca
 * properti English (source, pelanggan_id, created_at, whatsapp). Tanpa
 * pemetaan ini semua kolom itu terbaca `undefined` sehingga kolom Sumber
 * kosong dan waktu tampil "Tidak tercatat".
 */
function petakanBarisLog(r: Record<string, unknown>): BarisTransaksiLog {
  const p = (r.pelanggan ?? null) as Record<string, unknown> | null;
  return {
    id: (r.id_transaksi as string) ?? "",
    pelanggan_id: (r.id_pelanggan as string) ?? null,
    total: (r.total as number) ?? 0,
    diskon: (r.diskon as number) ?? 0,
    poin_dipakai: (r.poin_dipakai as number) ?? 0,
    poin_didapat: (r.poin_didapat as number) ?? 0,
    items: (r.items as unknown[]) ?? [],
    external_ref: (r.external_ref as string) ?? null,
    created_at: (r.dibuat_pada as string) ?? "",
    source: (r.sumber as string) ?? null,
    dicatat_oleh: (r.id_pencatat as string) ?? null,
    dicatat_oleh_nama: (r.dicatat_oleh_nama as string) ?? null,
    dicatat_pada: (r.dicatat_pada as string) ?? null,
    metode_bayar: (r.metode_bayar as string) ?? null,
    kode_pelanggan_majoo: (r.kode_pelanggan_majoo as string) ?? null,
    nama_pelanggan_majoo: (r.nama_pelanggan_majoo as string) ?? null,
    status_pencocokan: (r.status_pencocokan as string) ?? null,
    tanggal_majoo: (r.tanggal_majoo as string) ?? null,
    pelanggan: p
      ? {
          id: (p.id_pelanggan as string) ?? "",
          nama: (p.nama as string) ?? "",
          whatsapp: (p.nomor_whatsapp as string) ?? "",
          kode_majoo: (p.kode_majoo as string) ?? null,
          poin: (p.poin as number) ?? 0,
        }
      : null,
  };
}

/**
 * Handler log-transaksi untuk backend Supabase (produksi).
 * Dipanggil oleh dispatcher di src/app/api/log-transaksi/route.ts.
 * Admin sudah dicek di dispatcher.
 */
export async function handleGet(request: Request) {
  const param = new URL(request.url).searchParams;
  const detailId = param.get("detail");

  // ---------- Rincian satu transaksi + buku poinnya ----------
  if (detailId) {
    const admin = getKlienAdmin();

    const { data: mentah, error } = await admin
      .from("transaksi")
      .select("*, pelanggan(id_pelanggan, nama, nomor_whatsapp, poin, kode_majoo)")
      .eq("id_transaksi", detailId)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: "Gagal memuat transaksi." }, { status: 500 });
    }
    if (!mentah) {
      return NextResponse.json({ error: "Transaksi tidak ditemukan." }, { status: 404 });
    }
    // Petakan ke bentuk English yang dibaca halaman (lihat petakanBarisLog).
    const transaksi = petakanBarisLog(mentah as Record<string, unknown>);

    const { data: ledger, error: eLedger } = await admin
      .from("ledger_poin")
      .select("*")
      .eq("id_transaksi", detailId)
      .order("created_at", { ascending: true });

    if (eLedger) {
      return NextResponse.json({ error: "Gagal memuat buku poin transaksi ini." }, { status: 500 });
    }

    return NextResponse.json({
      transaksi,
      ledger: ledger ?? [],
    });
  }

  // ---------- Daftar log dengan filter ----------
  const cari = (param.get("cari") ?? "").trim();
  const source = param.get("source") ?? "";
  const status = param.get("status") ?? "";
  const dari = param.get("dari") ?? "";
  const sampai = param.get("sampai") ?? "";

  // Daftar sumber yang sah tinggal di @/lib/sumber, dipakai bersama halaman
  // Log Transaksi, Analitik, dan Dashboard. Sebelumnya daftar ini ditulis
  // ulang di tiga tempat dan `crm_pos` tidak ikut, sehingga melakukan filter
  // ke sumber itu dijawab HTTP 400 padahal datanya ada.
  if (source && !sumberDikenal(source)) {
    return NextResponse.json({ error: "Filter source tidak dikenali." }, { status: 400 });
  }
  if (
    status &&
    !STATUS_VALID.includes(status as (typeof STATUS_VALID)[number])
  ) {
    return NextResponse.json({ error: "Filter status tidak dikenali." }, { status: 400 });
  }
  if (!tanggalValid(dari) || !tanggalValid(sampai)) {
    return NextResponse.json(
      { error: "Filter tanggal tidak valid (format YYYY-MM-DD)." },
      { status: 400 },
    );
  }

  const admin = getKlienAdmin();

  // Filter sumber/status/tanggal dijalankan PostgREST; filter teks bebas
  // diterapkan di sisi server. Satu klausa .or() PostgREST tidak bisa
  // mencampur kolom tabel utama dan kolom tabel join (pelanggan.nama),
  // sehingga pencarian bebas dipindah ke penapisan lokal atas hasil
  // ambilSemua agar lintas tabel tetap bisa dicocokkan.
  const { data, error, terpotong } = await ambilSemua<BarisTransaksiLog>(
    (batasDari, batasSampai) => {
      let q = admin
        .from("transaksi")
        .select("*, pelanggan(id_pelanggan, nama, nomor_whatsapp, kode_majoo, poin)")
        .order("dibuat_pada", { ascending: false })
        .range(batasDari, batasSampai);

      if (source) q = q.eq("sumber", source);
      if (status) q = q.eq("status_pencocokan", status);
      if (dari) q = q.gte("tanggal_majoo", dari);
      if (sampai) q = q.lte("tanggal_majoo", sampai);

      return q;
    },
  );

  if (error) {
    return NextResponse.json({ error }, { status: 500 });
  }

  // Petakan ke bentuk English sebelum filter teks & dikirim ke halaman.
  let hasil = (data ?? []).map((r) => petakanBarisLog(r as Record<string, unknown>));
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
    terpotong,
  });
}
