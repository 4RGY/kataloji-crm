// Probe read-only: apakah mesin poin (ledger FIFO + hangus) benar-benar
// terpasang di DB produksi, dan berapa batch yang akan hangus.
// TIDAK menulis, TIDAK memanggil hanguskan_poin.
import "./muat-env.mts";
import { getKlienAdmin } from "../src/lib/supabase/admin.ts";

const admin = getKlienAdmin();

const { data, error } = await admin.rpc("saldo_poin", {
  p_pelanggan_id: "00000000-0000-0000-0000-000000000000",
});

if (error) {
  console.log("saldo_poin GAGAL dipanggil:", error.code, "|", error.message);
} else {
  console.log("saldo_poin ADA dan bisa dipanggil. Hasil uuid nol:", data);
}

// Cek keberadaan fungsi lain lewat pg_proc (tidak bisa via PostgREST biasa,
// jadi pakai RPC yang ada saja lalu andalkan pesan galat untuk membedakan).
for (const fn of ["tukar_poin", "hanguskan_poin", "poin_pencocokan_transaksi"]) {
  const { error: e } = await admin.rpc(fn as never, {} as never);
  const pesan = e?.message ?? "";
  const tidakAda = /Could not find the function|does not exist/i.test(pesan);
  console.log(`${fn}: ${tidakAda ? "TIDAK ADA" : "ADA"} ${pesan ? "| " + pesan.slice(0, 90) : ""}`);
}

console.log("\n=== Batch earn yang masih aktif ===");
const { data: batch, error: eB } = await admin
  .from("point_ledger")
  .select("id, pelanggan_id, poin_masuk, sisa, kedaluwarsa_pada, created_at")
  .eq("tipe", "earn")
  .gt("sisa", 0)
  .order("kedaluwarsa_pada", { ascending: true })
  .limit(20);

if (eB) {
  console.log("ERROR:", eB.code, eB.message);
} else if (!batch || batch.length === 0) {
  console.log("(tidak ada batch earn aktif)");
} else {
  const hariIni = new Date().toISOString().slice(0, 10);
  for (const b of batch) {
    const lewat = b.kedaluwarsa_pada && b.kedaluwarsa_pada <= hariIni;
    console.log(
      `  sisa ${String(b.sisa).padStart(3)} | exp ${b.kedaluwarsa_pada ?? "-"}${lewat ? "  <-- SUDAH LEWAT" : ""} | ${b.pelanggan_id.slice(0, 8)}`
    );
  }
}

console.log("\n=== Ringkasan ===");
const { count: totalEarn } = await admin
  .from("point_ledger")
  .select("*", { count: "exact", head: true })
  .eq("tipe", "earn");
const { count: totalExpire } = await admin
  .from("point_ledger")
  .select("*", { count: "exact", head: true })
  .eq("tipe", "expire");
console.log(`baris earn: ${totalEarn ?? 0}, baris expire: ${totalExpire ?? 0}`);
