// ============================================================
// Validasi masukan transaksi kasir (dipakai kedua backend)
// ============================================================
// Kenapa ada: sebelumnya server menyimpan apa adanya angka yang dikirim
// klien (subtotal, total, potongan poin, pembayaran, kembalian). Artinya
// permintaan yang dimanipulasi bisa tersimpan sebagai transaksi sah:
// total 1 rupiah padahal subtotal 30.000, atau poin dipakai tanpa
// potongan yang sepadan. Di sini semuanya dihitung ulang di server.
//
// Aturan (sama dengan perhitungan di halaman kasir):
//   subtotal      = jumlah harga_satuan x qty dari item
//   potongan_poin = poin_dipakai x NILAI_POIN
//   total         = subtotal - diskon + ppn + biaya_layanan - potongan_poin
// ============================================================

import { NILAI_POIN } from "@/lib/poin";

type ItemMasukan = {
  nama?: string;
  qty?: number;
  harga_satuan?: number;
  subtotal?: number;
};

export type AngkaTransaksi = {
  subtotal: number;
  diskon: number;
  ppn: number;
  biayaLayanan: number;
  total: number;
  poinDipakai: number;
  potonganPoin: number;
  jumlahBayar: number;
  kembalian: number;
};

const bulat = (n: unknown): number => Math.round(Number(n) || 0);

/**
 * Hitung ulang seluruh angka transaksi dari item dan aturannya.
 * Melempar Error dengan pesan Indonesia yang jelas kalau masukan tidak masuk akal.
 * `metodeBayar` menentukan apakah pembayaran/ kembalian diperiksa.
 */
export function hitungTransaksi(
  body: {
    items?: ItemMasukan[];
    diskon?: number;
    ppn?: number;
    biaya_layanan?: number;
    poin_dipakai?: number;
    jumlah_bayar?: number;
    metode_bayar?: string;
  },
  opsi: { nominalWajibCocok?: boolean; subtotalDikirim?: number; totalDikirim?: number } = {},
): AngkaTransaksi {
  const items = Array.isArray(body.items) ? body.items : [];
  for (const it of items) {
    const qty = bulat(it.qty);
    const harga = bulat(it.harga_satuan);
    if (qty <= 0) throw new Error("Jumlah item harus lebih dari nol.");
    if (harga < 0) throw new Error("Harga item tidak boleh minus.");
  }

  // Subtotal dihitung dari item, bukan dipercaya dari klien.
  const subtotal = items.reduce((s, it) => s + bulat(it.qty) * bulat(it.harga_satuan), 0);
  const diskon = bulat(body.diskon);
  const ppn = bulat(body.ppn);
  const biayaLayanan = bulat(body.biaya_layanan);
  const poinDipakai = bulat(body.poin_dipakai);

  if (diskon < 0 || ppn < 0 || biayaLayanan < 0) throw new Error("Diskon, PPN, dan biaya layanan tidak boleh minus.");
  if (diskon > subtotal) throw new Error("Diskon melebihi subtotal belanja.");
  if (poinDipakai < 0) throw new Error("Poin dipakai tidak boleh minus.");

  const potonganPoin = poinDipakai * NILAI_POIN;
  if (potonganPoin > subtotal - diskon) throw new Error("Potongan poin melebihi tagihan.");

  const total = Math.max(0, subtotal - diskon + ppn + biayaLayanan - potonganPoin);

  // Kalau klien mengirim angkanya, harus sama dengan hitungan server.
  // (Dua backend bisa berselisih pendapat soal angka ini; server menang.)
  if (opsi.subtotalDikirim !== undefined && bulat(opsi.subtotalDikirim) !== subtotal) {
    throw new Error("Subtotal tidak sesuai dengan item.");
  }
  if (opsi.totalDikirim !== undefined && bulat(opsi.totalDikirim) !== total) {
    throw new Error("Total tidak sesuai dengan hitungan server.");
  }

  const metodeBayar = String(body.metode_bayar ?? "tunai");
  let jumlahBayar = bulat(body.jumlah_bayar);
  let kembalian = 0;
  if (metodeBayar === "tunai") {
    if (jumlahBayar < total) throw new Error("Uang diterima kurang dari total.");
    kembalian = jumlahBayar - total;
  } else {
    // Non-tunai: uang diterima dianggap tepat sebesar total.
    jumlahBayar = total;
    kembalian = 0;
  }

  return {
    subtotal,
    diskon,
    ppn,
    biayaLayanan,
    total,
    poinDipakai,
    potonganPoin,
    jumlahBayar,
    kembalian,
  };
}
