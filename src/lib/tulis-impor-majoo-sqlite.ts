// ============================================================
// Modul Tulis Impor Majoo ke SQLite, Kataloji CRM
// ============================================================
// Padanan src/lib/tulis-impor-majoo.ts, tapi menulis ke SQLite lokal
// (d1/kataloji.db) bukan Supabase. Idempoten: mengimpor file yang sama
// dua kali tidak menggandakan data.
//
// Kunci dedup:
//   - pelanggan.kode_majoo   (UNIQUE, partial WHERE NOT NULL di skema)
//   - transaksi.external_ref (UNIQUE)
//
// Pola yang sama dengan versi Supabase: SELECT dulu per kunci, lalu
// INSERT atau lewati secara eksplisit. Pelanggan/transaksi yang sudah ada
// TIDAK ditimpa (data CRM tercatat dipertahankan).
//
// Perbedaan penting vs Supabase: skema SQLite TIDAK punya trigger
// hitung poin saat INSERT transaksi. Poin baru diterbitkan saat transaksi
// dipasangkan ke pelanggan lewat halaman Pencocokan (terbitkanPoinCocok).
// Jadi impor hanya menulis baris mentah + status menunggu_pencocokan.
// ============================================================

import {
  type BarisPelangganMajoo,
  type BarisTransaksiMajoo,
  cekWhatsappImpor,
} from "./impor-majoo";
import { getDb, nomorBerikutnya, waktuSekarang } from "./db";

export interface RingkasanImpor {
  pelanggan: { dibuat: number; diperbarui: number; dilewati: number; gagal: number };
  transaksi: {
    dibuat: number;
    diperbarui: number;
    dilewati: number;
    gagal: number;
    menunggu_pencocokan: number;
  };
  galat: { baris: number; pesan: string }[];
}

const kosong = () => ({
  pelanggan: { dibuat: 0, diperbarui: 0, dilewati: 0, gagal: 0 },
  transaksi: { dibuat: 0, diperbarui: 0, dilewati: 0, gagal: 0, menunggu_pencocokan: 0 },
  galat: [] as { baris: number; pesan: string }[],
});

/** Label pencatat untuk jejak audit. */
const PENCATAT_IMPOR = "Impor Majoo";

/** Cari id pelanggan berdasarkan kode Majoo. */
function cariPelangganByKode(kode: string): string | null {
  const row = getDb()
    .prepare(`SELECT id_pelanggan FROM pelanggan WHERE kode_majoo = ?`)
    .get(kode) as { id_pelanggan: string } | undefined;
  return row?.id_pelanggan ?? null;
}

/** Cek transaksi sudah ada berdasarkan external_ref. */
function adaTransaksiByRef(ref: string): boolean {
  const row = getDb()
    .prepare(`SELECT 1 FROM transaksi WHERE external_ref = ? LIMIT 1`)
    .get(ref);
  return Boolean(row);
}

function tulisPelanggan(b: BarisPelangganMajoo): { hasil: "dibuat" | "dilewati" | "gagal"; alasan?: string } {
  const wa = cekWhatsappImpor(b.whatsapp);
  if (!wa.ok) {
    return { hasil: "dilewati", alasan: wa.alasan ?? "nomor WhatsApp tidak sah" };
  }

  const sudahAda = cariPelangganByKode(b.kode_majoo);
  if (sudahAda) {
    return { hasil: "dilewati", alasan: "sudah ada di CRM, data yang tersimpan tidak ditimpa" };
  }

  try {
    const id = nomorBerikutnya("pelanggan", "PLG");
    getDb()
      .prepare(
        `INSERT INTO pelanggan
           (id_pelanggan, nama, nomor_whatsapp, tanggal_lahir, jenis_kelamin,
            email, alamat, kode_majoo, dibuat_pada, diubah_pada)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        b.nama,
        wa.normal,
        b.tgl_lahir || null,
        b.jenis_kelamin || null,
        b.email || null,
        b.alamat || null,
        b.kode_majoo,
        waktuSekarang(),
        waktuSekarang(),
      );
    return { hasil: "dibuat" };
  } catch {
    return { hasil: "gagal" };
  }
}

function tulisTransaksi(b: BarisTransaksiMajoo): { hasil: "dibuat" | "dilewati" | "gagal"; alasan?: string } {
  if (b.total <= 0) {
    return { hasil: "dilewati", alasan: "total tidak valid" };
  }
  if (adaTransaksiByRef(b.external_ref)) {
    return { hasil: "dilewati", alasan: "sudah pernah diimpor, tidak ditimpa" };
  }

  try {
    const id = nomorBerikutnya("transaksi", "TRX");
    getDb()
      .prepare(
        `INSERT INTO transaksi
           (id_transaksi, id_pelanggan, subtotal, diskon, ppn, biaya_layanan,
            potongan_poin, total, jumlah_bayar, kembalian, metode_bayar, items,
            sumber, external_ref, status_pencocokan, nama_pelanggan_majoo,
            kode_pelanggan_majoo, tanggal_majoo, nama_pencatat, dibuat_pada)
         VALUES (?, NULL, ?, 0, 0, 0, 0, ?, ?, 0, ?, ?, 'majoo_import', ?,
                 'menunggu_pencocokan', ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        b.total,
        b.total,
        b.total,
        b.metode_bayar || "tunai",
        JSON.stringify(b.items.length ? b.items : []),
        b.external_ref,
        b.nama_pelanggan_majoo || null,
        b.kode_pelanggan_majoo || null,
        b.tanggal || null,
        PENCATAT_IMPOR,
        waktuSekarang(),
      );
    return { hasil: "dibuat" };
  } catch (e) {
    return {
      hasil: "gagal",
      alasan: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Fungsi utama. Signature disesuaikan supaya route tidak perlu tahu DB. */
export function tulisImporMajooSqlite(
  pelanggan: BarisPelangganMajoo[],
  transaksi: BarisTransaksiMajoo[],
): RingkasanImpor {
  const ringkas = kosong();

  for (const b of pelanggan) {
    const { hasil, alasan } = tulisPelanggan(b);
    ringkas.pelanggan[hasil]++;
    if (hasil === "dilewati") {
      ringkas.galat.push({
        baris: b.baris,
        pesan: `Pelanggan "${b.nama}" dilewati: ${alasan ?? "tidak memenuhi syarat"}`,
      });
    } else if (hasil === "gagal") {
      ringkas.galat.push({ baris: b.baris, pesan: `Pelanggan "${b.nama}" gagal ditulis ke database.` });
    }
  }

  for (const b of transaksi) {
    const { hasil, alasan } = tulisTransaksi(b);
    ringkas.transaksi[hasil]++;
    if (hasil === "dilewati") {
      ringkas.galat.push({
        baris: b.baris,
        pesan: `Transaksi "${b.external_ref}" dilewati: ${alasan ?? "tidak memenuhi syarat"}`,
      });
    } else if (hasil === "gagal") {
      ringkas.galat.push({ baris: b.baris, pesan: `Transaksi "${b.external_ref}" gagal ditulis ke database.` });
    }
  }

  const baris = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM transaksi WHERE status_pencocokan = 'menunggu_pencocokan'`)
    .get() as { n: number };
  ringkas.transaksi.menunggu_pencocokan = Number(baris.n) || 0;

  return ringkas;
}
