// ============================================================
// Route API Impor Majoo, Kataloji CRM
// ============================================================
// Hanya admin yang boleh mengimpor data. Dua tahap:
//   1. POST mode=preview : baca file ekspor Majoo, kembalikan hasil parsing
//      untuk ditinjau, tanpa menulis apa pun. Yang sudah ada dihitung
//      (hanya baca) agar UI tahu mana yang akan dilewati.
//   2. POST mode=apply   : baca ulang file, lalu tulis ke SQLite secara
//      idempoten (dedup via pelanggan.kode_majoo & transaksi.external_ref).
//
// File dibaca di server (xlsx tidak dikirim ke browser). Sumber data kini
// SQLite lokal; otorisasi tetap wajibAdmin (Supabase).
// ============================================================

import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { parseMajoo } from "@/lib/impor-majoo";
import { tulisImporMajooSqlite } from "@/lib/tulis-impor-majoo-sqlite";
import { getDb } from "@/lib/db";

/** Ukuran maksimum file (10 MB), cukup untuk ekspor harian Majoo. */
const MAKS_BYTE = 10 * 1024 * 1024;

/** Baca ArrayBuffer jadi array baris 2D (sheet pertama). */
function bacaBaris(buffer: ArrayBuffer): unknown[][] {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const namaSheet = wb.SheetNames[0];
  const ws = wb.Sheets[namaSheet];
  return XLSX.utils.sheet_to_json(ws, {
    header: 1,
    raw: false,
    defval: "",
  }) as unknown[][];
}

/** Ambil berkas dari body multipart, kembali ke null bila tidak ada. */
async function ambilBerkas(request: Request): Promise<File | null> {
  const form = await request.formData();
  const berkas = form.get("file");
  if (!(berkas instanceof File)) return null;
  return berkas;
}

/**
 * Handler impor Majoo POST untuk backend SQLite (lokal dev).
 * Admin sudah dicek di dispatcher.
 */
export async function handlePost(request: Request) {
  const mode = new URL(request.url).searchParams.get("mode") ?? "";
  if (mode !== "preview" && mode !== "apply") {
    return NextResponse.json(
      { error: "Parameter mode harus 'preview' atau 'apply'." },
      { status: 400 },
    );
  }

  const berkas = await ambilBerkas(request);
  if (!berkas) {
    return NextResponse.json(
      { error: "Berkas tidak ditemukan. Pilih file ekspor Majoo (.xlsx/.xls/.csv)." },
      { status: 400 },
    );
  }
  if (berkas.size > MAKS_BYTE) {
    return NextResponse.json({ error: "Ukuran file melebihi 10 MB." }, { status: 413 });
  }

  let baris: unknown[][];
  try {
    baris = bacaBaris(await berkas.arrayBuffer());
  } catch {
    return NextResponse.json(
      { error: "File tidak bisa dibaca. Pastikan formatnya .xlsx/.xls/.csv dari Majoo." },
      { status: 400 },
    );
  }

  const hasil = parseMajoo(baris);

  if (hasil.pelanggan.length === 0 && hasil.transaksi.length === 0) {
    return NextResponse.json(
      {
        error:
          "Tidak ada data yang dikenali. Pastikan file berisi ekspor Data Pelanggan " +
          "atau Detail Penjualan dari Majoo (bukan PDF/laporan).",
      },
      { status: 400 },
    );
  }

  // ---------- Tahap tinjau (preview) ----------
  if (mode === "preview") {
    const db = getDb();
    const kodeP = hasil.pelanggan.map((p) => p.kode_majoo);
    const refT = hasil.transaksi.map((t) => t.external_ref);

    const pelSudah = new Set<string>();
    if (kodeP.length) {
      const placeholder = kodeP.map(() => "?").join(",");
      const rows = db
        .prepare(`SELECT kode_majoo FROM pelanggan WHERE kode_majoo IN (${placeholder})`)
        .all(...kodeP) as { kode_majoo: string }[];
      for (const r of rows) pelSudah.add(r.kode_majoo);
    }
    const trxSudah = new Set<string>();
    if (refT.length) {
      const placeholder = refT.map(() => "?").join(",");
      const rows = db
        .prepare(`SELECT external_ref FROM transaksi WHERE external_ref IN (${placeholder})`)
        .all(...refT) as { external_ref: string }[];
      for (const r of rows) trxSudah.add(r.external_ref);
    }

    const pelBaru = hasil.pelanggan.filter((p) => !pelSudah.has(p.kode_majoo)).length;
    const trxBaru = hasil.transaksi.filter((t) => !trxSudah.has(t.external_ref)).length;

    return NextResponse.json({
      jumlah: {
        pelanggan: hasil.pelanggan.length,
        transaksi: hasil.transaksi.length,
        dilewati: hasil.dilewati.length,
      },
      rincian: {
        pelangganBaru: pelBaru,
        pelangganSudahAda: hasil.pelanggan.length - pelBaru,
        transaksiBaru: trxBaru,
        transaksiSudahAda: hasil.transaksi.length - trxBaru,
      },
      pelanggan: hasil.pelanggan,
      transaksi: hasil.transaksi,
      dilewati: hasil.dilewati,
    });
  }

  // ---------- Tahap tulis (apply) ----------
  const ringkasan = tulisImporMajooSqlite(hasil.pelanggan, hasil.transaksi);
  return NextResponse.json({ ringkasan });
}
