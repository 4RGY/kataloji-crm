// Uji impor tanpa timpa, HANYA data "QA Buangan" (aman untuk DB produksi).
// Membuktikan: (1) baru dibuat, (2) impor ulang TIDAK menimpa nilai,
// (3) impor ulang TIDAK menggandakan. Hanya baris uji yang dibuat skrip ini
// yang dihapus di akhir, dilacak lewat ID.
import "./muat-env.mts";
const { getKlienAdmin } = await import("../src/lib/supabase/admin.ts");
const { parseMajoo } = await import("../src/lib/impor-majoo.ts");
const { tulisImporMajoo } = await import("../src/lib/tulis-impor-majoo.ts");

const KODE = "QA-IMP-KODE-1";
const REF = "QA-IMP-TRX-1";
const WA = "0812" + String(Date.now()).slice(-6) + "77";
const admin = getKlienAdmin();
const dibuatPelangganIds: string[] = [];
const dibuatTrxIds: string[] = [];
let lulus = 0;
let gagal = 0;
const cek = (nama: string, ok: boolean) => {
  console.log((ok ? "LULUS " : "GAGAL ") + nama);
  if (ok) lulus++;
  else gagal++;
};

const pelRaw = [
  ["Data Pelanggan", "", ""], ["Pencarian", "", ""], ["Date Generated: 19/09/2026", "", ""],
  ["", "", ""], ["", "", ""], ["", "", ""],
  ["Kode Pelanggan", "Nama Pelanggan", "No Telepon", "Tanggal Lahir", "Jenis Kelamin", "Email", "Alamat"],
  [KODE, "QA Buangan Impor", WA, "19/09/2000", "L", "qa@example.com", "Jl. QA 1"],
];
const trxRaw = [
  ["No", "Total Penjualan", "Metode Pembayaran", "Produk"],
  [REF, "75.900", "QRIS", "Kopi Uji"],
];
const trxRaw2 = [
  ["No", "Total Penjualan", "Metode Pembayaran", "Produk"],
  [REF, "99.000", "TUNAI", "Menu Beda"],
];

try {
  const p1 = parseMajoo(pelRaw).pelanggan;
  const t1 = parseMajoo(trxRaw).transaksi;

  // (1) Tulis pertama: harus dibuat
  const r1 = await tulisImporMajoo(admin, p1, t1);
  cek("tulis pertama membuat 1 pelanggan", r1.pelanggan.dibuat === 1);
  cek("tulis pertama membuat 1 transaksi", r1.transaksi.dibuat === 1);

  // Kolom live: id_pelanggan / nomor_whatsapp / id_transaksi (bukan id/whatsapp).
  const { data: pel } = await admin.from("pelanggan").select("id_pelanggan,nama,nomor_whatsapp").eq("kode_majoo", KODE);
  const { data: trx } = await admin
    .from("transaksi")
    .select("id_transaksi,total,metode_bayar,subtotal,jumlah_bayar")
    .eq("external_ref", REF);
  (pel ?? []).forEach((x) => dibuatPelangganIds.push(x.id_pelanggan));
  (trx ?? []).forEach((x) => dibuatTrxIds.push(x.id_transaksi));
  cek("pelanggan tersimpan dengan nama awal", pel?.[0]?.nama === "QA Buangan Impor");
  cek("transaksi tersimpan dengan total awal 75900", Number(trx?.[0]?.total) === 75900);
  // POS native mewajibkan subtotal NOT NULL; impor mengisi subtotal = total
  // karena ekspor Majoo tidak memisahkan pajak.
  cek("subtotal terisi = total (syarat POS native)", Number(trx?.[0]?.subtotal) === 75900);
  cek("jumlah_bayar terisi = total", Number(trx?.[0]?.jumlah_bayar) === 75900);

  // (2) Impor ulang dengan nilai BEDA: nilai lama harus tetap
  const p2 = parseMajoo(pelRaw.map((r, i) => (i === 7 ? [KODE, "NAMA DIUBAH", WA, "01/01/1990", "P", "x@x.com", "Alamat lain"] : r))).pelanggan;
  const t2 = parseMajoo(trxRaw2).transaksi;
  const r2 = await tulisImporMajoo(admin, p2, t2);
  cek("impor ulang: pelanggan dilewati, tidak diperbarui", r2.pelanggan.diperbarui === 0 && r2.pelanggan.dilewati >= 1);
  cek("impor ulang: transaksi dilewati, tidak diperbarui", r2.transaksi.diperbarui === 0 && r2.transaksi.dilewati >= 1);

  const { data: pel2 } = await admin.from("pelanggan").select("nama").eq("kode_majoo", KODE);
  const { data: trx2 } = await admin.from("transaksi").select("total,metode_bayar").eq("external_ref", REF);
  cek("nama pelanggan TIDAK berubah ke NAMA DIUBAH", pel2?.[0]?.nama === "QA Buangan Impor");
  cek("total transaksi TIDAK berubah dari 75900 ke 99000", Number(trx2?.[0]?.total) === 75900);
  // Parser menormalkan "QRIS" -> "qris" (CHECK constraint database hanya
  // menerima huruf kecil). Yang diuji di sini: nilai tersimpan tetap "qris"
  // dan TIDAK berubah saat impor ulang mengirim "TUNAI".
  cek("metode TIDAK berubah dari qris", trx2?.[0]?.metode_bayar === "qris");

  // (3) Tidak menggandakan
  cek("tidak ada pelanggan ganda", (pel2 ?? []).length === 1);
  cek("tidak ada transaksi ganda", (trx2 ?? []).length === 1);
} finally {
  // Bersihkan HANYA baris yang dibuat skrip ini (dilacak ID).
  // Kolomnya id_transaksi / id_pelanggan, bukan "id".
  if (dibuatTrxIds.length) await admin.from("transaksi").delete().in("id_transaksi", dibuatTrxIds);
  if (dibuatPelangganIds.length) await admin.from("pelanggan").delete().in("id_pelanggan", dibuatPelangganIds);
  console.log(`bersih: ${dibuatTrxIds.length} transaksi, ${dibuatPelangganIds.length} pelanggan uji dihapus`);
}
console.log(`=== ${lulus} LULUS, ${gagal} GAGAL ===`);
process.exit(gagal ? 1 : 0);
