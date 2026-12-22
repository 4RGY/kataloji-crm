// ============================================================
// Modul Tulis Impor Majoo, Kataloji CRM
// ============================================================
// Menulis baris hasil parseMajoo() ke Supabase dengan aman dan idempoten:
// mengimpor file yang sama dua kali tidak menghasilkan data ganda.
//
// Kunci dedup:
//   - pelanggan.kode_majoo  (unique partial index, WHERE NOT NULL)
//   - transaksi.external_ref (unique partial index, WHERE NOT NULL)
//
// Kenapa UPSERT manual, bukan .upsert() dari supabase-js: kedua indeks unik
// di atas adalah indeks PARTIAL (hanya berlaku untuk baris non-NULL), dan
// .upsert() mengandalkan pelanggaran unik untuk tahu kapan harus update.
// Indeks partial + kolom nullable membuat .upsert() tidak bisa diandalkan,
// jadi kita SELECT dulu per kunci, lalu INSERT atau UPDATE secara eksplisit.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type BarisPelangganMajoo,
  type BarisTransaksiMajoo,
  cekWhatsappImpor,
} from "./impor-majoo";
import { kodeBerikutnya } from "./backend/supabase/kode-urut";

// ---------- Tipe hasil ----------

export interface RingkasanImpor {
  pelanggan: {
    dibuat: number;
    diperbarui: number;
    dilewati: number;
    gagal: number;
  };
  transaksi: {
    dibuat: number;
    diperbarui: number;
    dilewati: number;
    gagal: number;
    /** Jumlah transaksi yang tertahan menunggu pencocokan pelanggan. */
    menunggu_pencocokan: number;
  };
  galat: { baris: number; pesan: string }[];
}

const kosong = () => ({
  pelanggan: { dibuat: 0, diperbarui: 0, dilewati: 0, gagal: 0 },
  transaksi: { dibuat: 0, diperbarui: 0, dilewati: 0, gagal: 0, menunggu_pencocokan: 0 },
  galat: [] as { baris: number; pesan: string }[],
});

/** Label pencatat untuk jejak audit: jelas bahwa baris berasal dari impor. */
const PENCATAT_IMPOR = "Impor Majoo";

// ---------- Bantuan ambil id pelanggan yang sudah ada ----------

async function cariPelangganByKode(
  admin: SupabaseClient,
  kode: string,
): Promise<string | null> {
  const { data } = await admin
    .from("pelanggan")
    .select("id_pelanggan")
    .eq("kode_majoo", kode)
    .maybeSingle();
  return (data?.id_pelanggan as string | undefined) ?? null;
}

// ---------- Tulis pelanggan ----------

// Hasil penulisan satu baris BESERTA alasannya. Sebelumnya fungsi ini hanya
// mengembalikan status, lalu pemanggil menebak alasannya dan mencetak kalimat
// yang salah ("total tidak valid" padahal barisnya cuma duplikat). Alasannya
// sekarang dibawa dari tempat kejadian.
interface HasilTulis {
  hasil: "dibuat" | "diperbarui" | "dilewati" | "gagal";
  alasan?: string;
}

async function tulisPelanggan(
  admin: SupabaseClient,
  b: BarisPelangganMajoo,
): Promise<HasilTulis> {
  // Validasi WhatsApp (NOT NULL + CHECK di database). Nomor yang tidak lolos
  // dilewati dengan alasan, bukan di-insert memakai nilai palsu.
  const wa = cekWhatsappImpor(b.whatsapp);
  if (!wa.ok) {
    return { hasil: "dilewati", alasan: wa.alasan ?? "nomor WhatsApp tidak sah" };
  }

  const kolom = {
    kode_majoo: b.kode_majoo,
    nama: b.nama,
    nomor_whatsapp: wa.normal,
    tgl_lahir: b.tgl_lahir || null,
    jenis_kelamin: b.jenis_kelamin || null,
    email: b.email || null,
    alamat: b.alamat || null,
  };

  // Sudah ada (dikenali lewat kode_majoo): JANGAN ditimpa. Data CRM yang
  // sudah tercatat (nama, WA, tanggal lahir) dibiarkan. Dilewati, bukan update.
  const sudahAda = await cariPelangganByKode(admin, b.kode_majoo);
  if (sudahAda) {
    return { hasil: "dilewati", alasan: "sudah ada di CRM, data yang tersimpan tidak ditimpa" };
  }

  // id_pelanggan PRIMARY KEY teks tanpa default di Live: nomornya wajib dari
  // generate_id, kalau tidak insert ditolak NOT NULL.
  const idPelanggan = await kodeBerikutnya(admin, "pelanggan");
  const { error } = await admin
    .from("pelanggan")
    .insert({ ...kolom, id_pelanggan: idPelanggan });
  return { hasil: error ? "gagal" : "dibuat" };
}

// ---------- Kolom tambahan untuk update ----------
// Jalur UPDATE (impor ulang file yang sama): trigger hitung_poin hanya
// jalan saat INSERT, jadi di sini resolusi pencocokan dilakukan eksplisit.
// Kalau pelanggan sudah dikenal, pelanggan_id di-set (trigger
// trg_transaksi_pencocokan yang menerbitkan poinnya). Kalau belum,
// status menunggu_pencocokan dipertahankan.

interface BarisTransaksiTerkait {
  id: string;
  pelanggan_id: string | null;
  status_pencocokan: string;
}

async function ambilTransaksiTerkait(
  admin: SupabaseClient,
  ref: string,
): Promise<BarisTransaksiTerkait | null> {
  const { data } = await admin
    .from("transaksi")
    .select("id_transaksi, id_pelanggan, status_pencocokan")
    .eq("external_ref", ref)
    .maybeSingle();
  return data as BarisTransaksiTerkait | null;
}

// ---------- Tulis transaksi ----------

async function tulisTransaksi(
  admin: SupabaseClient,
  b: BarisTransaksiMajoo,
): Promise<HasilTulis> {
  // Total wajib (kolom NOT NULL tanpa default). Tanpa nomor transaksi pun
  // sudah disaring di parser, tapi total masih bisa 0 bila sel rusak.
  if (b.total <= 0) {
    return { hasil: "dilewati", alasan: "total tidak valid" };
  }

  const kolom = {
    external_ref: b.external_ref,
    total: b.total,
    // Kolom struk POS native wajib terisi (subtotal NOT NULL sejak
    // pos-menu-promo.sql). Ekspor Majoo hanya memberi TOTAL akhir yang sudah
    // termasuk pajak, tanpa rincian subtotal/PPN/biaya layanan. Karena itu
    // subtotal diisi sama dengan total dan komponen pajak ditulis 0, bukan
    // dikira-kira. Konsekuensinya basis poin impor = total, sama seperti
    // sebelum POS native.
    subtotal: b.total,
    diskon: 0,
    ppn: 0,
    biaya_layanan: 0,
    jumlah_bayar: b.total,
    kembalian: 0,
    metode_bayar: b.metode_bayar || null,
    // items disimpan sebagai jsonb array [{nama, qty}], bentuk yang sama
    // dengan kolom items milik transaksi manual.
    items: b.items.length ? b.items : [],
    // Tanggal transaksi di Majoo (H+1): basis filter dan aturan poin.
    tanggal_majoo: b.tanggal || null,
    // Pengenal Majoo ikut disimpan apa adanya. Resolusi ke pelanggan
    // dilakukan trigger hitung_poin_transaksi (INSERT) / di bawah (UPDATE).
    kode_pelanggan_majoo: b.kode_pelanggan_majoo || null,
    nama_pelanggan_majoo: b.nama_pelanggan_majoo || null,
    sumber: "majoo_import",
    dicatat_oleh_nama: PENCATAT_IMPOR,
  };

  const terkait = await ambilTransaksiTerkait(admin, b.external_ref);
  if (terkait) {
    // Sudah ada: JANGAN disentuh. Nilai, tautan pelanggan, dan poin yang sudah
    // diterbitkan tidak berubah. Transaksi yang belum tertaut bisa ditautkan
    // lewat halaman Pencocokan, bukan lewat impor.
    return { hasil: "dilewati", alasan: "sudah pernah diimpor, tidak ditimpa" };
  }

  // id_transaksi juga PRIMARY KEY teks tanpa default di Live.
  const idTransaksi = await kodeBerikutnya(admin, "transaksi");
  const { error } = await admin
    .from("transaksi")
    .insert({ ...kolom, id_transaksi: idTransaksi });
  return { hasil: error ? "gagal" : "dibuat" };
}

// ---------- Fungsi utama ----------

export async function tulisImporMajoo(
  admin: SupabaseClient,
  pelanggan: BarisPelangganMajoo[],
  transaksi: BarisTransaksiMajoo[],
): Promise<RingkasanImpor> {
  const ringkas = kosong();

  // Pelanggan dulu, supaya bila suatu saat ekspor transaksi memuat kode
  // pelanggan, relasinya sudah tersedia. Untuk sekarang relasi tetap NULL.
  for (const b of pelanggan) {
    const { hasil, alasan } = await tulisPelanggan(admin, b);
    ringkas.pelanggan[hasil]++;
    if (hasil === "dilewati") {
      ringkas.galat.push({
        baris: b.baris,
        pesan: `Pelanggan "${b.nama}" dilewati: ${alasan ?? "tidak memenuhi syarat"}`,
      });
    } else if (hasil === "gagal") {
      ringkas.galat.push({
        baris: b.baris,
        pesan: `Pelanggan "${b.nama}" gagal ditulis ke database.`,
      });
    }
  }

  for (const b of transaksi) {
    const { hasil, alasan } = await tulisTransaksi(admin, b);
    ringkas.transaksi[hasil]++;
    if (hasil === "dilewati") {
      ringkas.galat.push({
        baris: b.baris,
        pesan: `Transaksi "${b.external_ref}" dilewati: ${alasan ?? "tidak memenuhi syarat"}`,
      });
    } else if (hasil === "gagal") {
      ringkas.galat.push({
        baris: b.baris,
        pesan: `Transaksi "${b.external_ref}" gagal ditulis ke database.`,
      });
    }
  }

  // Hitung transaksi yang masih tertahan menunggu pencocokan, supaya
  // ringkasan UI bisa mengarahkan admin ke halaman Pencocokan.
  const { count } = await admin
    .from("transaksi")
    .select("id", { count: "exact", head: true })
    .eq("status_pencocokan", "menunggu_pencocokan");
  ringkas.transaksi.menunggu_pencocokan = count ?? 0;

  return ringkas;
}
