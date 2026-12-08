// ============================================================
// Handler data Kasir/POS (Supabase) — Kataloji CRM
// ============================================================
// GET  /api/kasir        -> { menu, kategori, promo, pengaturan, riwayat, kasKecilHariIni }
// GET  /api/kasir?detail=<id> -> { detail, items, pengaturan }
// POST /api/kasir        -> { aksi: "transaksi" | "kas_kecil" | "pelanggan", ... }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/kasir.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";

/**
 * Sisipkan baris dengan kode urut berformat PREFIX-XXXX (mis. PLG-0009 /
 * TRX-0021). Live schema menjadikan id_pelanggan & id_transaksi NOT NULL
 * tanpa default, jadi INSERT tanpa kode selalu gagal 23502. Ambil nomor
 * terbesar lalu +1, ulangi kalau kena bentrok primary key (23505, race).
 */
async function sisipkanBerkode<T>(
  admin: ReturnType<typeof getKlienAdmin>,
  tabel: "pelanggan" | "transaksi",
  kolomId: string,
  prefix: string,
  baris: Record<string, unknown>,
  pilih: string,
): Promise<T> {
  const { data: terbesar, error: eKode } = await admin
    .from(tabel)
    .select(kolomId)
    .order(kolomId, { ascending: false })
    .limit(1)
    .maybeSingle();
  if (eKode) throw new Error(eKode.message);

  let urut = 0;
  const barisTerbesar = terbesar as Record<string, unknown> | null;
  const m = (barisTerbesar?.[kolomId] as string | undefined)?.match(
    new RegExp("^" + prefix + "-(\\d+)$"),
  );
  if (m) urut = parseInt(m[1], 10);

  for (let percobaan = 0; percobaan < 5; percobaan++) {
    urut += 1;
    const kode = prefix + "-" + String(urut).padStart(4, "0");
    const { data, error } = await admin
      .from(tabel)
      .insert({ ...baris, [kolomId]: kode })
      .select(pilih)
      .single();
    if (!error) return data as T;
    if (error.code === "23505" || /duplicate key/i.test(error.message)) continue;
    throw new Error(error.message);
  }
  throw new Error("Gagal menyimpan setelah beberapa kali mencoba.");
}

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
  const admin = getKlienAdmin();

  if (detailId) {
    const [{ data: detail }, { data: trx }, { data: pengaturan }] = await Promise.all([
      admin
        .from("transaksi")
        .select("subtotal, diskon, ppn, biaya_layanan, potongan_poin, poin_didapat, jumlah_bayar, kembalian")
        .eq("id_transaksi", detailId)
        .maybeSingle(),
      admin.from("transaksi_item").select("nama, qty, harga_satuan, subtotal").eq("id_transaksi", detailId),
      admin.from("settings").select("kunci, nilai").in("kunci", KUNCI_STRUK),
    ]);
    return NextResponse.json({
      detail: detail ?? null,
      items: trx ?? [],
      pengaturan: pengaturan ?? [],
    });
  }

  const [menuRes, katRes, promoRes, setRes, riwayatRes] = await Promise.all([
    admin.from("menu").select("id_menu, nama, harga, id_kategori, gambar_url").eq("aktif", true).order("nama"),
    admin.from("kategori_menu").select("id_kategori, nama, urutan").order("urutan"),
    admin.from("promo").select("id_promo, nama, tipe, nilai, syarat_min").eq("aktif", true).order("nama"),
    admin.from("settings").select("kunci, nilai").in("kunci", ["ppn_persen", "biaya_layanan_persen"]),
    admin
      .from("transaksi")
      .select("id_transaksi, total, no_nota, metode_bayar, dibuat_pada, items, pelanggan(nama)")
      .order("dibuat_pada", { ascending: false })
      .limit(30),
  ]);

  // Pencatatan kas kecil (petty cash) sudah dihapus — backend tidak lagi
  // menyediakan endpoint kas_kecil.

  // Map kolom Indonesia → field English yang frontend kasir harapkan
  type Baris = Record<string, unknown>;
  const mapMenu = (menuRes.data ?? []).map((r: Baris) => ({
    id: r.id_menu, nama: r.nama, harga: r.harga, kategori_id: r.id_kategori, gambar_url: r.gambar_url,
  }));
  const mapKat = (katRes.data ?? []).map((r: Baris) => ({
    id: r.id_kategori, nama: r.nama, urutan: r.urutan,
  }));
  const mapPromo = (promoRes.data ?? []).map((r: Baris) => ({
    id: r.id_promo, nama: r.nama, tipe: r.tipe, nilai: r.nilai, syarat_min: r.syarat_min,
  }));
  const mapSettings = (setRes.data ?? []).map((r: Baris) => ({
    key: r.kunci, value: r.nilai,
  }));
  const mapRiwayat = (riwayatRes.data ?? []).map((r: Baris) => ({
    id: r.id_transaksi, total: r.total, no_nota: r.no_nota, metode_bayar: r.metode_bayar,
    created_at: r.dibuat_pada, items: r.items, pelanggan: r.pelanggan,
  }));

  return NextResponse.json({
    menu: mapMenu,
    kategori: mapKat,
    promo: mapPromo,
    pengaturan: mapSettings,
    riwayat: mapRiwayat,
    kasKecilHariIni: 0,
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
  nominal?: number;
  kategori?: string;
  keterangan?: string;
  nama?: string;
  whatsapp?: string;
  tgl_lahir?: string | null;
};

export async function handlePost(request: Request) {
  const admin = getKlienAdmin();
  try {
    const body = (await request.json()) as MasukanKasir;
    const aksi = typeof body.aksi === "string" ? body.aksi : "";

    if (aksi === "pelanggan") {
      const nama = (body.nama ?? "").trim();
      const whatsapp = (body.whatsapp ?? "").trim();
      if (!nama || !whatsapp) throw new Error("Nama dan WhatsApp wajib diisi.");
      // id_pelanggan wajib diisi (NOT NULL tanpa default) -> generate PLG-XXXX.
      const data = await sisipkanBerkode<{
        id_pelanggan: string; nama: string; nomor_whatsapp: string; poin: number;
      }>(admin, "pelanggan", "id_pelanggan", "PLG",
        { nama, nomor_whatsapp: whatsapp, tgl_lahir: body.tgl_lahir || null },
        "id_pelanggan, nama, nomor_whatsapp, poin");
      return NextResponse.json({
        pelanggan: data ? {
          id: data.id_pelanggan, nama: data.nama,
          whatsapp: data.nomor_whatsapp, poin: data.poin,
        } : null,
      }, { status: 201 });
    }

    if (aksi === "kas_kecil") {
      throw new Error("Fitur kas kecil tidak tersedia.");
    }

    if (aksi === "transaksi") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) throw new Error("Keranjang kosong.");
      const total = Math.round(Number(body.total) || 0);
      if (total < 0) throw new Error("Total tidak boleh minus.");

      // id_transaksi wajib diisi (NOT NULL tanpa default) -> generate TRX-XXXX.
      const data = await sisipkanBerkode<{
        id_transaksi: string; no_nota: string | null; poin_didapat: number | null;
      }>(admin, "transaksi", "id_transaksi", "TRX", {
        id_pelanggan: body.pelanggan_id ?? null,
        subtotal: Math.round(Number(body.subtotal) || 0),
        diskon: Math.round(Number(body.diskon) || 0),
        ppn: Math.round(Number(body.ppn) || 0),
        biaya_layanan: Math.round(Number(body.biaya_layanan) || 0),
        total,
        potongan_poin: Math.round(Number(body.poin_dipakai) || 0),
        sumber: "crm_pos",
        metode_bayar: body.metode_bayar ?? "tunai",
        jumlah_bayar: Math.round(Number(body.jumlah_bayar) || 0),
        kembalian: Math.round(Number(body.kembalian) || 0),
        items,
        id_pencatat: body.dicatat_oleh ?? null,
        dicatat_oleh_nama: body.dicatat_oleh_nama ?? null,
        dicatat_pada: new Date().toISOString(),
      }, "id_transaksi, no_nota, poin_didapat");

      // Item juga disimpan ke tabel transaksi_item (SQLite menyimpannya di JSON).
      const barisItem = items.map((i) => ({
        id_transaksi: data.id_transaksi,
        id_menu: i.menu_id ?? null,
        nama: i.nama ?? "",
        qty: i.qty ?? 1,
        harga_satuan: i.harga_satuan ?? 0,
        subtotal: i.subtotal ?? 0,
        catatan: i.catatan ?? null,
      }));
      await admin.from("transaksi_item").insert(barisItem);

      return NextResponse.json(
        { transaksi: { id: data.id_transaksi, no_nota: data.no_nota, poin_didapat: data.poin_didapat ?? 0 } },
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
