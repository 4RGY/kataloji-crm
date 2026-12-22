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
import { normalisasiWhatsapp } from "@/lib/pelanggan";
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
      .select("id_pelanggan, nama, nomor_whatsapp, poin")
      .or(`nama.ilike.%${cari}%,nomor_whatsapp.ilike.%${cari}%`)
      .limit(10);
    return NextResponse.json({
      kandidat: (data ?? []).map((r: Record<string, unknown>) => ({
        id: r.id_pelanggan,
        nama: r.nama,
        whatsapp: r.nomor_whatsapp,
        poin: Number(r.poin) || 0,
      })),
    });
  }

  // Dipakai halaman sebelum menyimpan: satu nomor WhatsApp = satu pelanggan.
  if (cekWhatsapp) {
    const wa = normalisasiWhatsapp(cekWhatsapp);
    if (!wa.startsWith("62") || wa.length < 11 || wa.length > 15) {
      return NextResponse.json(
        { error: "Nomor WhatsApp tidak valid (11 sampai 15 angka, berawalan 62)." },
        { status: 400 },
      );
    }
    const { data: kembar } = await admin
      .from("pelanggan")
      .select("id_pelanggan, nama")
      .eq("nomor_whatsapp", wa)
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
      .from("ledger_poin")
      .select("id_ledger, tipe, poin_masuk, poin_keluar, sisa, kedaluwarsa_pada, keterangan, created_at")
      .eq("id_pelanggan", id)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const ledger = (data ?? []).map((r: Record<string, unknown>) => ({
      id: r.id_ledger, tipe: r.tipe, poin_masuk: r.poin_masuk,
      poin_keluar: r.poin_keluar, sisa: r.sisa,
      kedaluwarsa_pada: r.kedaluwarsa_pada, keterangan: r.keterangan,
      created_at: r.created_at,
    }));
    return NextResponse.json({ ledger });
  }

  // Kolom arsip mungkin belum terpasang di DB lama.
  const KOLOM_ARSIP = "id_pelanggan, nama, nomor_whatsapp, tgl_lahir, poin, dibuat_pada, diarsipkan_pada, alasan_arsip";
  const KOLOM_DASAR = "id_pelanggan, nama, nomor_whatsapp, tgl_lahir, poin, dibuat_pada";
  const cobaArsip = await admin.from("pelanggan").select("diarsipkan_pada").limit(1);
  const arsipSiap = !cobaArsip.error;
  const kolom = arsipSiap ? KOLOM_ARSIP : KOLOM_DASAR;

  try {
    const pelangganRaw = await ambilSemua<Record<string, unknown>>((dari, sampai) =>
      admin
        .from("pelanggan")
        .select(kolom)
        .order("nama", { ascending: true })
        .range(dari, sampai) as unknown as PromiseLike<{
        data: Record<string, unknown>[] | null;
        error: { message: string } | null;
      }>,
    );

    // Map kolom Supabase (id_pelanggan / nomor_whatsapp / dibuat_pada)
    // ke kontrak API yang dibaca frontend (id / whatsapp / created_at).
    const pelanggan = (pelangganRaw ?? []).map((r: Record<string, unknown>) => ({
      id: r.id_pelanggan,
      nama: r.nama,
      whatsapp: r.nomor_whatsapp,
      tgl_lahir: r.tgl_lahir,
      poin: Number(r.poin) || 0,
      created_at: r.dibuat_pada,
      diarsipkan_pada: r.diarsipkan_pada ?? null,
      alasan_arsip: r.alasan_arsip ?? null,
    }));

    // Kegagalan membaca transaksi tidak menggagalkan daftar pelanggan.
    let transaksi: Record<string, unknown>[] = [];
    try {
      transaksi = await ambilSemua<Record<string, unknown>>((dari, sampai) => admin
        .from("transaksi")
        .select("id_transaksi, total, dibuat_pada, id_pelanggan, dicatat_oleh_nama, external_ref")
        .order("dibuat_pada", { ascending: false })
        .range(dari, sampai),
      );
    } catch {
      transaksi = [];
    }
    const transaksiMap = (transaksi ?? []).map((r: Record<string, unknown>) => ({
      id: r.id_transaksi,
      total: r.total,
      created_at: r.dibuat_pada,
      pelanggan_id: r.id_pelanggan,
      dicatat_oleh_nama: r.dicatat_oleh_nama,
      external_ref: r.external_ref,
    }));

    return NextResponse.json({ pelanggan, transaksi: transaksiMap, arsipSiap });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal memuat pelanggan." },
      { status: 500 },
    );
  }
}

type MasukanBaru = { nama?: unknown; whatsapp?: unknown; tgl_lahir?: unknown };

/**
 * Sisipkan kode pelanggan baru berformat PLG-XXXX (kolom id_pelanggan).
 *
 * Live schema menjadikan id_pelanggan NOT NULL tanpa default, sehingga
 * INSERT tanpa kode selalu gagal 23502 dan nomor WhatsApp tidak pernah
 * masuk ke CRM. Pola yang sama dipakai kataloji-web: ambil nomor terbesar
 * lalu +1, ulangi kalau kena bentrok primary key (23505, race dua daftar).
 */
async function sisipkanPelanggan<T>(
  admin: ReturnType<typeof getKlienAdmin>,
  baris: Record<string, unknown>,
  pilih: string,
): Promise<T> {
  // id_pelanggan adalah PRIMARY KEY teks tanpa default di live; nomornya dari
  // generate_id (atomik, lewat tabel penomoran) supaya tidak bentrok.
  for (let percobaan = 0; percobaan < 5; percobaan++) {
    const kode = await kodeBerikutnya(admin, "pelanggan");
    const { data, error } = await admin
      .from("pelanggan")
      .insert({ ...baris, id_pelanggan: kode })
      .select(pilih)
      .single();
    if (!error) return data as T;
    // Bentrok id unik (race) -> coba nomor berikutnya.
    if (error.code === "23505" || /duplicate key/i.test(error.message)) continue;
    throw new Error(error.message);
  }
  throw new Error("Gagal menyimpan pelanggan setelah beberapa kali mencoba.");
}

export async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as MasukanBaru;
    const nama = typeof body.nama === "string" ? body.nama.trim() : "";
    const whatsappInput = typeof body.whatsapp === "string" ? body.whatsapp.trim() : "";
    const tglLahir = typeof body.tgl_lahir === "string" ? body.tgl_lahir : null;
    if (!nama) throw new Error("Nama pelanggan wajib diisi.");
    if (!whatsappInput) throw new Error("Nomor WhatsApp wajib diisi.");

    const whatsapp = normalisasiWhatsapp(whatsappInput);
    if (!whatsapp.startsWith("62") || whatsapp.length < 11 || whatsapp.length > 15) {
      throw new Error("Nomor WhatsApp harus nomor Indonesia dengan panjang 11 sampai 15 angka.");
    }

    const admin = getKlienAdmin();
    const { data: kembar } = await admin
      .from("pelanggan")
      .select("id_pelanggan, nama")
      .eq("nomor_whatsapp", whatsapp)
      .limit(1);
    if (kembar && kembar.length > 0) {
      return NextResponse.json(
        { error: `Nomor WhatsApp sudah terdaftar atas nama ${kembar[0].nama}.` },
        { status: 409 },
      );
    }

    const data = await sisipkanPelanggan<{ id_pelanggan: string }>(
      admin,
      { nama, nomor_whatsapp: whatsapp, tgl_lahir: tglLahir },
      "id_pelanggan",
    );
    return NextResponse.json({ id: data?.id_pelanggan }, { status: 201 });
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
        ? await admin.rpc("arsipkan_pelanggan", { p_id_pelanggan: id, p_alasan: alasan })
        : await admin.rpc("kembalikan_pelanggan", { p_id_pelanggan: id });
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Gagal mengubah status pelanggan." },
      { status: 400 },
    );
  }
}
