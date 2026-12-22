// ============================================================
// Uji validasi transaksi kasir (murni, tanpa database)
// ============================================================
// Menjaga temuan audit: server TIDAK boleh mempercayai angka hitungan
// dari klien (subtotal, total, potongan poin, pembayaran, kembalian).
// Jalankan: npx tsx scripts/uji-validasi-transaksi.mts

import { hitungTransaksi } from "../src/lib/validasi-transaksi.ts";

let lulus = 0;
let gagal = 0;

function cek(nama: string, kondisi: boolean, detail = "") {
  console.log(`${kondisi ? "PASS" : "FAIL"}  ${nama}${detail ? " -> " + detail : ""}`);
  if (kondisi) lulus++;
  else gagal++;
}

function tolak(nama: string, fn: () => unknown, potonganPesan: string) {
  try {
    fn();
    cek(nama, false, "seharusnya ditolak, tapi lolos");
  } catch (e) {
    const pesan = e instanceof Error ? e.message : String(e);
    cek(nama, pesan.includes(potonganPesan), pesan.slice(0, 70));
  }
}

// ---- dasar: 2 item, subtotal 60.000, PPN 10%, layanan 5%, diskon 10.000 ----
const dasar = {
  items: [
    { nama: "Kopi A", qty: 2, harga_satuan: 20000 },
    { nama: "Kopi B", qty: 1, harga_satuan: 20000 },
  ],
  diskon: 10000,
  ppn: 6000,
  biaya_layanan: 3000,
  poin_dipakai: 2,
  jumlah_bayar: 100000,
  metode_bayar: "tunai",
};

// 1) Hitungan normal: 60.000 - 10.000 + 6.000 + 3.000 - 2.000 = 57.000
const a = hitungTransaksi(dasar);
cek("subtotal dihitung dari item (bukan dari klien)", a.subtotal === 60000, String(a.subtotal));
cek("potongan poin = poin x 1000", a.potonganPoin === 2000, String(a.potonganPoin));
cek("total = sub - diskon + ppn + layanan - poin", a.total === 57000, String(a.total));
cek("kembalian dihitung server", a.kembalian === 43000, String(a.kembalian));

// 2) Manipulasi yang dulu lolos: total dari klien jauh lebih kecil.
tolak(
  "total kiriman klien tidak boleh lebih kecil dari hitungan",
  () => hitungTransaksi(dasar, { totalDikirim: 1 }),
  "Total tidak sesuai",
);

// 3) Subtotal kiriman tidak sesuai item.
tolak(
  "subtotal kiriman harus sama dengan jumlah item",
  () => hitungTransaksi(dasar, { subtotalDikirim: 1000 }),
  "Subtotal tidak sesuai",
);

// 4) Uang diterima kurang dari total.
tolak(
  "tunai kurang dari total ditolak",
  () => hitungTransaksi({ ...dasar, jumlah_bayar: 1000 }),
  "kurang dari total",
);

// 5) Potongan poin melebihi tagihan.
tolak(
  "potongan poin melebihi tagihan ditolak",
  () => hitungTransaksi({ ...dasar, poin_dipakai: 100 }),
  "melebihi tagihan",
);

// 6) qty nol / negatif.
tolak("qty 0 ditolak", () => hitungTransaksi({ ...dasar, items: [{ qty: 0, harga_satuan: 1000 }] }), "lebih dari nol");

// 7) Diskon melebihi subtotal.
tolak("diskon melebihi subtotal ditolak", () => hitungTransaksi({ ...dasar, diskon: 999999 }), "melebihi subtotal");

// 8) Non-tunai: jumlah bayar dipaksa = total, kembalian 0.
const b = hitungTransaksi({ ...dasar, metode_bayar: "qris", jumlah_bayar: 1 });
cek("non-tunai: jumlah bayar = total", b.jumlahBayar === b.total, `${b.jumlahBayar}/${b.total}`);
cek("non-tunai: kembalian 0", b.kembalian === 0, String(b.kembalian));

console.log(`\n=== ${lulus} LULUS, ${gagal} GAGAL ===`);
process.exit(gagal === 0 ? 0 : 1);
