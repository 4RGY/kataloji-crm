// ============================================================
// Handler data Campaign (Supabase) — Kataloji CRM
// ============================================================
// GET  /api/campaign -> { pelanggan, transaksi, ledger, terkirim, tabelSiap }
// POST /api/campaign -> catat pengiriman campaign
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/campaign.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";
import { kodeBerikutnya } from "./kode-urut";

const UKURAN_HALAMAN = 1000;
const BATAS_AMAN = 20000;

async function ambilSemua<T>(
  bangun: (dari: number, sampai: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const semua: T[] = [];
  for (let dari = 0; dari < BATAS_AMAN; dari += UKURAN_HALAMAN) {
    const { data, error } = await bangun(dari, dari + UKURAN_HALAMAN - 1);
    if (error) throw new Error(error.message);
    const potongan = data ?? [];
    semua.push(...potongan);
    if (potongan.length < UKURAN_HALAMAN) break;
  }
  return semua;
}

export async function handleGet() {
  const admin = getKlienAdmin();
  try {
    const [pelanggan, transaksi, ledger] = await Promise.all([
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("pelanggan")
          .select("id_pelanggan, nama, nomor_whatsapp, tgl_lahir")
          .order("dibuat_pada", { ascending: false })
          .range(dari, sampai),
      ),
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("transaksi")
          .select("id_pelanggan, dibuat_pada")
          .order("dibuat_pada", { ascending: false })
          .range(dari, sampai),
      ),
      ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("ledger_poin")
          .select("id_pelanggan, tipe, sisa, kedaluwarsa_pada, created_at")
          .order("created_at", { ascending: false })
          .range(dari, sampai),
      ),
    ]);

    const { data: kirim, error: errKirim } = await admin
      .from("campaign_kirim")
      .select("id_pelanggan, segmen, dikirim_pada");

    return NextResponse.json({
      pelanggan: pelanggan.map((p) => ({
        id: p.id_pelanggan,
        nama: p.nama,
        whatsapp: p.nomor_whatsapp,
        tgl_lahir: p.tgl_lahir,
      })),
      transaksi: transaksi.map((t) => ({
        pelanggan_id: t.id_pelanggan,
        created_at: t.dibuat_pada,
      })),
      ledger: ledger.map((r) => ({
        pelanggan_id: r.id_pelanggan,
        tipe: r.tipe,
        sisa: r.sisa,
        kedaluwarsa_pada: r.kedaluwarsa_pada,
      })),
      terkirim: errKirim ? [] : (kirim ?? []).map((r) => ({
        pelanggan_id: r.id_pelanggan,
        segmen: r.segmen,
        dikirim_pada: r.dikirim_pada,
      })),
      tabelSiap: !errKirim,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memuat data campaign." },
      { status: 500 },
    );
  }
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
      throw new Error("id_pelanggan, segmen, dan pesan wajib dikirim.");
    }

    const admin = getKlienAdmin();
    // id_kampanye adalah PRIMARY KEY teks tanpa default di live; nomornya
    // dari generate_id (atomik, lewat tabel penomoran).
    const id_kampanye = await kodeBerikutnya(admin, "kampanye");
    const { data, error } = await admin
      .from("campaign_kirim")
      .insert({
        id_kampanye,
        id_pelanggan: pelangganId,
        segmen,
        pesan,
        id_pengirim: pengirim,
        nama_pengirim: pengirim,
      })
      .select("id_pelanggan, segmen, dikirim_pada")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true, kiriman: data }, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mencatat pengiriman campaign." },
      { status: 400 },
    );
  }
}
