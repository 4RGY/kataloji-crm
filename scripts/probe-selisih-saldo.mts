// Probe read-only: bandingkan cache pelanggan.poin dengan saldo_poin().
// Kalau ada selisih, artinya UI yang membaca kolom cache menampilkan angka
// yang tidak bisa ditukar. TIDAK menulis apa pun.
import "./muat-env.mts";
import { getKlienAdmin } from "../src/lib/supabase/admin.ts";

const admin = getKlienAdmin();
const hariIni = new Date().toISOString().slice(0, 10);

const { data: pelanggan, error } = await admin
  .from("pelanggan")
  .select("id, nama, poin")
  .order("nama");

if (error) {
  console.log("ERROR baca pelanggan:", error.code, error.message);
  process.exit(1);
}

let selisih = 0;
for (const p of pelanggan ?? []) {
  const { data: saldo } = await admin.rpc("saldo_poin", { p_pelanggan_id: p.id });
  const beda = (p.poin ?? 0) - (saldo ?? 0);
  const tanda = beda === 0 ? "sama" : beda > 0 ? `CACHE LEBIH ${beda}` : `CACHE KURANG ${Math.abs(beda)}`;
  if (beda !== 0) selisih++;
  console.log(`${String(p.nama).padEnd(24)} cache=${String(p.poin).padStart(3)} saldo=${String(saldo).padStart(3)}  ${tanda}`);
}

console.log(`\nhari ini: ${hariIni}`);
console.log(`pelanggan dengan selisih: ${selisih} dari ${pelanggan?.length ?? 0}`);

// Batch yang tanggalnya sudah lewat tapi sisa masih > 0
const { data: lewat } = await admin
  .from("point_ledger")
  .select("id, pelanggan_id, sisa, kedaluwarsa_pada")
  .eq("tipe", "earn")
  .gt("sisa", 0)
  .lte("kedaluwarsa_pada", hariIni);

console.log(`\nbatch kedaluwarsa yang BELUM disapu: ${lewat?.length ?? 0}`);
for (const b of lewat ?? []) {
  console.log(`  sisa ${b.sisa} exp ${b.kedaluwarsa_pada} pelanggan ${String(b.pelanggan_id).slice(0, 8)}`);
}
