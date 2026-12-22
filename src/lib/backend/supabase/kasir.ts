// ============================================================
// Handler data Kasir/POS (Supabase) — Kataloji CRM
// ============================================================
// GET  /api/kasir        -> { menu, kategori, promo, pengaturan, riwayat }
// GET  /api/kasir?detail=<id> -> { detail, items, pengaturan }
// POST /api/kasir        -> { aksi: "transaksi" | "pelanggan", ... }
//
// Bentuk respons SAMA dengan versi SQLite
// (src/lib/backend/sqlite/kasir.ts).
// ============================================================

import { NextResponse } from "next/server";
import { getKlienAdmin } from "@/lib/supabase/admin";
import { hitungTransaksi } from "@/lib/validasi-transaksi";
import { kodeBerikutnya } from "./kode-urut";
import { tipeDariDb } from "./promo";

/**
 * Sisipkan baris pelanggan dengan kode PLG-XXXX (id_pelanggan NOT NULL tanpa
 * default). Live schema menjadikan id_pelanggan TEXT, jadi generate di sisi
 * server dan ulangi kalau bentrok primary key (23505, race).
 */
async function sisipkanPelanggan(
  admin: ReturnType<typeof getKlienAdmin>,
  baris: Record<string, unknown>,
): Promise<{ id_pelanggan: string; nama: string; nomor_whatsapp: string; poin: number }> {
  let urut = 0;
  const { data: terbesar } = await admin
    .from("pelanggan")
    .select("id_pelanggan")
    .order("id_pelanggan", { ascending: false })
    .limit(1)
    .maybeSingle();
  const m = (terbesar?.id_pelanggan as string | undefined)?.match(/^PLG-(\d+)$/);
  if (m) urut = parseInt(m[1], 10);

  for (let percobaan = 0; percobaan < 5; percobaan++) {
    urut += 1;
    const kode = `PLG-${String(urut).padStart(4, "0")}`;
    const { data, error } = await admin
      .from("pelanggan")
      .insert({ ...baris, id_pelanggan: kode })
      .select("id_pelanggan, nama, nomor_whatsapp, poin")
      .single();
    if (!error) return data as { id_pelanggan: string; nama: string; nomor_whatsapp: string; poin: number };
    if (error.code === "23505" || /duplicate key/i.test(error.message)) continue;
    throw new Error(error.message);
  }
  throw new Error("Gagal menyimpan pelanggan setelah beberapa kali mencoba.");
}

/** Rapiin nomor WhatsApp ke bentuk kanonik (angka saja, awalan 62). */
function normalisasiWhatsapp(no: string): string {
  let d = no.replace(/\D/g, "");
  if (d.startsWith("0")) d = "62" + d.slice(1);
  else if (d.startsWith("8")) d = "62" + d;
  else if (d.startsWith("620")) d = "62" + d.slice(3);
  return d;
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
        .select("subtotal, diskon, ppn, biaya_layanan, potongan_poin, poin_didapat, jumlah_bayar, kembalian, items")
        .eq("id_transaksi", detailId)
        .maybeSingle(),
      admin.from("transaksi").select("items").eq("id_transaksi", detailId).maybeSingle(),
      admin.from("settings").select("kunci, nilai").in("kunci", KUNCI_STRUK),
    ]);
    let items: unknown[] = [];
    const rawItems = trx?.items;
    if (Array.isArray(rawItems)) items = rawItems;
    else if (typeof rawItems === "string") {
      try {
        const parsed: unknown = JSON.parse(rawItems);
        if (Array.isArray(parsed)) items = parsed;
      } catch {
        items = [];
      }
    }
    return NextResponse.json({
      detail: detail ? { ...detail, items: undefined } : null,
      items,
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
    id: r.id_promo, nama: r.nama, tipe: tipeDariDb(r.tipe), nilai: r.nilai, syarat_min: r.syarat_min,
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
      const whatsappRaw = (body.whatsapp ?? "").trim();
      if (!nama || !whatsappRaw) throw new Error("Nama dan WhatsApp wajib diisi.");

      const whatsapp = normalisasiWhatsapp(whatsappRaw);
      if (!whatsapp.startsWith("62") || whatsapp.length < 11 || whatsapp.length > 15) {
        throw new Error("Nomor WhatsApp tidak valid (11 sampai 15 angka, berawalan 62).");
      }

      // Satu nomor WhatsApp = satu pelanggan. Cek duplikat sebelum insert.
      const { data: kembar } = await admin
        .from("pelanggan")
        .select("id_pelanggan, nama")
        .eq("nomor_whatsapp", whatsapp)
        .limit(1);
      if (kembar && kembar.length > 0) {
        throw new Error(`Nomor WhatsApp sudah terdaftar atas nama ${kembar[0].nama}.`);
      }

      const data = await sisipkanPelanggan(admin, {
        nama,
        nomor_whatsapp: whatsapp,
        tgl_lahir: body.tgl_lahir || null,
      });
      return NextResponse.json(
        {
          pelanggan: {
            id: data.id_pelanggan,
            nama: data.nama,
            whatsapp: data.nomor_whatsapp,
            poin: data.poin,
          },
        },
        { status: 201 },
      );
    }

    if (aksi === "transaksi") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) throw new Error("Keranjang kosong.");

      // Semua angka dihitung ulang di server: subtotal dari item, total dari
      // komponennya, potongan poin dari nilai poin, dan pembayaran/kembalian.
      // Sebelumnya nilai dari klien disimpan apa adanya.
      const angka = hitungTransaksi(body, {
        subtotalDikirim: body.subtotal,
        totalDikirim: body.total,
      });
      const total = angka.total;
      const poinDipakai = angka.poinDipakai;

      // id_transaksi di Live Supabase adalah TEXT (TRX-XXXX cocok). Buat kode
      // urut di sisi server agar tidak ada baris tanpa ID.
      // id_transaksi di Live Supabase adalah TEXT (TRX-XXXX). Nomornya dari
      // generate_id (atomik, lewat tabel penomoran) supaya tidak bentrok
      // dengan jalur lain seperti impor Majoo.
      const idTransaksi = await kodeBerikutnya(admin, "transaksi");
      const urut = parseInt(idTransaksi.split("-")[1] ?? "0", 10);

      const tanggal = new Date();
      const kunci = `${String(tanggal.getFullYear()).slice(2)}${String(tanggal.getMonth() + 1).padStart(2, "0")}${String(tanggal.getDate()).padStart(2, "0")}`;
      const noNota = `KTL/${kunci}/${String(urut).padStart(4, "0")}`;

      const poinDipakaiCek = poinDipakai;
      if (poinDipakaiCek > 0 && !body.pelanggan_id) {
        throw new Error("Pilih pelanggan dulu untuk memakai poin.");
      }

      const { data: trx, error: eTrx } = await admin
        .from("transaksi")
        .insert({
          id_transaksi: idTransaksi,
          id_pelanggan: body.pelanggan_id ?? null,
          subtotal: angka.subtotal,
          diskon: angka.diskon,
          ppn: angka.ppn,
          biaya_layanan: angka.biayaLayanan,
          total,
          potongan_poin: angka.potonganPoin,
          sumber: "crm_pos",
          metode_bayar: body.metode_bayar ?? "tunai",
          external_ref: body.external_ref ?? null,
          jumlah_bayar: angka.jumlahBayar,
          kembalian: angka.kembalian,
          items,
          id_pencatat: body.dicatat_oleh ?? null,
          dicatat_oleh_nama: body.dicatat_oleh_nama ?? null,
          nama_pencatat: body.dicatat_oleh_nama ?? null,
          dicatat_pada: new Date().toISOString(),
        })
        .select("id_transaksi, no_nota, poin_didapat")
        .single();
      if (eTrx) {
        // Trigger Live memotong poin dari potongan_poin saat insert. Kalau saldo
        // kurang, trigger membatalkan insert (tidak ada transaksi tersimpan).
        const pesan = eTrx.message.toLowerCase().includes("poin tidak cukup")
          ? "Poin pelanggan tidak cukup. Transaksi dibatalkan."
          : eTrx.message;
        throw new Error(pesan);
      }

      // Item disimpan ke transaksi_item. Kolomnya: id (uuid default),
      // transaksi_id (uuid, FK ke transaksi.id_transaksi), menu_id, nama, qty,
      // harga_satuan, subtotal. Tidak ada kolom catatan di live schema.
      // id_transaksi di live adalah TEXT, bukan uuid — jadi INSERT item dengan
      // transaksi_id teks akan ditolak DB. Kita simpan items di kolom JSON
      // `items` pada transaksi (yang sudah diinsert di atas) dan skip baris
      // item terpisah untuk menghindari FK gagal. Item detail dibaca kembali
      // dari kolom items saat GET detail.
      //
      // Catatan: jika di masa depan live schema diubah sehingga transaksi_id
      // menerima teks, baris item bisa diunggah ulang dari kolom items ini.



      return NextResponse.json(
        {
          transaksi: {
            id: trx.id_transaksi,
            no_nota: trx.no_nota ?? noNota,
            poin_didapat: Number(trx.poin_didapat) || 0,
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
