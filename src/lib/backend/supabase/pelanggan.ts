// ============================================================
// Handler data Pelanggan (Supabase) — Kataloji CRM
// ============================================================
// GET    /api/pelanggan            -> { pelanggan, transaksi, arsipSiap }
// GET    /api/pelanggan?id=...     -> { ledger } (30 baris terakhir)
// POST   /api/pelanggan            -> tambah pelanggan
// PATCH  /api/pelanggan            -> { id, aksi: "arsip"|"kembalikan", alasan? }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/pelanggan.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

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

export async function handleGet(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const cekWhatsapp = url.searchParams.get("cek_whatsapp");
  const cari = url.searchParams.get("cari");
  const admin = getKlienAdmin();

  // Dipakai halaman kasir untuk mencari pelanggan saat menautkan transaksi.
  if (cari) {
    const { data } = await admin
      .from("pelanggan")
      .select("id, nama, whatsapp, poin")
      .or(`nama.ilike.%${cari}%,whatsapp.ilike.%${cari}%`)
      .limit(10);
    return NextResponse.json({ kandidat: data ?? [] });
  }

  // Dipakai halaman sebelum menyimpan: satu nomor WhatsApp = satu pelanggan.
  if (cekWhatsapp) {
    const { data: kembar } = await admin
      .from("pelanggan")
      .select("nama")
      .eq("whatsapp", cekWhatsapp)
      .limit(1);
    if (kembar && kembar.length > 0) {
      return NextResponse.json(
        { error: `Nomor WhatsApp sudah terdaftar atas nama ${kembar[0].nama}.` },
        { status: 409 },
      );
    }
    return NextResponse.json({ tersedia: true });
  }

  if (id) {
    const { data, error } = await admin
      .from("point_ledger")
      .select("id, tipe, poin_masuk, poin_keluar, sisa, kedaluwarsa_pada, keterangan, created_at")
      .eq("pelanggan_id", id)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ledger: data ?? [] });
  }

  // Kolom arsip mungkin belum terpasang di DB lama.
  const KOLOM_ARSIP = "id, nama, whatsapp, tgl_lahir, poin, created_at, diarsipkan_pada, alasan_arsip";
  const KOLOM_DASAR = "id, nama, whatsapp, tgl_lahir, poin, created_at";
  const cobaArsip = await admin.from("pelanggan").select("diarsipkan_pada").limit(1);
  const arsipSiap = !cobaArsip.error;
  const kolom = arsipSiap ? KOLOM_ARSIP : KOLOM_DASAR;

  try {
    const pelanggan = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
      admin
        .from("pelanggan")
        .select(kolom)
        .order("nama", { ascending: true })
        .range(dari, sampai) as unknown as PromiseLike<{
        data: Record<string, unknown>[] | null;
        error: { message: string } | null;
      }>,
    );

    // Kegagalan membaca transaksi tidak menggagalkan daftar pelanggan.
    let transaksi: Record<string, unknown>[] = [];
    try {
      transaksi = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
        admin
          .from("transaksi")
          .select("id, total, created_at, pelanggan_id, dicatat_oleh_nama, external_ref")
          .order("created_at", { ascending: false })
          .range(dari, sampai),
      );
    } catch {
      transaksi = [];
    }

    return NextResponse.json({ pelanggan, transaksi, arsipSiap });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memuat pelanggan." },
      { status: 500 },
    );
  }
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

    const admin = getKlienAdmin();
    const { data: kembar } = await admin
      .from("pelanggan")
      .select("id, nama")
      .eq("whatsapp", whatsapp)
      .limit(1);
    if (kembar && kembar.length > 0) {
      return NextResponse.json(
        { error: `Nomor WhatsApp sudah terdaftar atas nama ${kembar[0].nama}.` },
        { status: 409 },
      );
    }

    const { data, error } = await admin
      .from("pelanggan")
      .insert({ nama, whatsapp, tgl_lahir: tglLahir })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ id: data.id }, { status: 201 });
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

    const admin = getKlienAdmin();
    const { error } =
      aksi === "arsip"
        ? await admin.rpc("arsipkan_pelanggan", { p_pelanggan_id: id, p_alasan: alasan })
        : await admin.rpc("kembalikan_pelanggan", { p_pelanggan_id: id });
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mengubah status pelanggan." },
      { status: 400 },
    );
  }
}
