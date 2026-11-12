// ============================================================
// Uji gerbang + sifat idempoten route /api/cron/sapu-poin.
//
// PENTING SOAL KESELAMATAN DATA
// Route ini memperbaiki cache pelanggan ASLI. Menjalankannya di dalam suite
// berarti suite boleh menulis ke data produksi. Karena itu uji ini TIDAK
// memanggil jalur sukses saat ada drift:
//
//   - Kalau cache produksi sudah sinkron -> panggil sukses (efeknya nol,
//     hanya membaca), lalu pastikan tidak ada yang berubah.
//   - Kalau ada drift -> uji BERHENTI dan melaporkan FAIL tanpa memanggil
//     jalur sukses. Perbaikan diserahkan ke scheduler/manusia, bukan ke uji.
//
// Yang diuji:
//   1. tanpa header        -> 401
//   2. header salah        -> 401
//   3. header benar        -> 200 dan idempoten (panggilan kedua tanpa efek)
//   4. CRON_SECRET kosong  -> 503 (gagal tertutup)
// ============================================================
import "./muat-env.mts";
import { getKlienAdmin } from "../src/lib/supabase/admin.ts";

let lulus = 0;
let gagal = 0;

function cek(nama: string, kondisi: boolean, detail = "") {
  console.log(`${kondisi ? "PASS" : "FAIL"}  ${nama}${detail ? " -> " + detail : ""}`);
  if (kondisi) lulus++;
  else gagal++;
}

const admin = getKlienAdmin();

/** Snapshot cache + saldo ledger untuk semua pelanggan. */
async function snapshot() {
  const { data, error } = await admin.from("pelanggan").select("id, nama, poin");
  if (error) throw new Error("gagal baca pelanggan: " + error.message);

  const baris: Array<{ id: string; nama: string; cache: number; saldo: number }> = [];
  for (const p of data ?? []) {
    const { data: saldo } = await admin.rpc("saldo_poin", { p_pelanggan_id: p.id });
    const angka = typeof saldo === "number" ? saldo : Number(saldo);
    baris.push({
      id: p.id,
      nama: p.nama,
      cache: p.poin ?? 0,
      saldo: Number.isFinite(angka) ? angka : -1,
    });
  }
  return baris;
}

const RAHASIA = "uji-lokal-secret-panjang-sekali-32";
process.env.CRON_SECRET = RAHASIA;
const { GET, POST } = await import("../src/app/api/cron/sapu-poin/route.ts");

async function panggil(
  header: string | null,
  opsi: { metode?: "GET" | "POST"; bearer?: boolean } = {},
) {
  const metode = opsi.metode ?? "POST";
  const h = new Headers();
  if (header !== null) {
    h.set(opsi.bearer ? "authorization" : "x-cron-secret",
      opsi.bearer ? `Bearer ${header}` : header);
  }
  const req = new Request("http://localhost/api/cron/sapu-poin", { method: metode, headers: h });
  const res = metode === "GET" ? await GET(req) : await POST(req);
  return { status: res.status, isi: (await res.json()) as Record<string, unknown> };
}

// ---------- 1. Gerbang otorisasi ----------
const tanpa = await panggil(null);
cek("tanpa header ditolak 401", tanpa.status === 401, `status ${tanpa.status}`);

const salah = await panggil("palsu");
cek("header salah ditolak 401", salah.status === 401, `status ${salah.status}`);

// Vercel Cron memakai GET + Authorization: Bearer.
const bearerSalah = await panggil("palsu", { metode: "GET", bearer: true });
cek("GET + Bearer salah ditolak 401", bearerSalah.status === 401, `status ${bearerSalah.status}`);

// ---------- 2. Gagal tertutup saat secret kosong ----------
const simpan = process.env.CRON_SECRET;
process.env.CRON_SECRET = "";
const kosong = await panggil(RAHASIA);
cek("CRON_SECRET kosong ditolak 503", kosong.status === 503, `status ${kosong.status}`);
process.env.CRON_SECRET = simpan;

// ---------- 3. Jangan menyentuh produksi kalau ada drift ----------
const sebelum = await snapshot();
const drift = sebelum.filter((p) => p.cache !== p.saldo);

if (drift.length > 0) {
  cek(
    "cache produksi sinkron sebelum uji sukses",
    false,
    `${drift.length} pelanggan melenceng: ` +
      drift.map((d) => `${d.nama} cache=${d.cache} saldo=${d.saldo}`).join(", ") +
      " (jalur sukses TIDAK dipanggil agar uji tidak menulis data produksi)",
  );
} else {
  // Aman: jalur sukses tidak akan mengubah apa pun karena sudah sinkron.
  // Jalur sukses lewat GET + Bearer, persis seperti Vercel Cron memanggil.
  const sukses = await panggil(RAHASIA, { metode: "GET", bearer: true });
  cek("header benar menghasilkan 200", sukses.status === 200, `status ${sukses.status}`);
  cek(
    "tidak ada cache yang perlu diperbaiki",
    Array.isArray(sukses.isi.cache_diperbaiki) && sukses.isi.cache_diperbaiki.length === 0,
    JSON.stringify(sukses.isi.cache_diperbaiki),
  );
  cek(
    "semua pelanggan diperiksa",
    sukses.isi.pelanggan_diperiksa === sebelum.length,
    `${sukses.isi.pelanggan_diperiksa}/${sebelum.length}`,
  );

  // ---------- 4. Idempoten: panggilan kedua tanpa efek ----------
  const kedua = await panggil(RAHASIA);
  cek("panggilan kedua tetap 200", kedua.status === 200, `status ${kedua.status}`);
  cek(
    "panggilan kedua tanpa perubahan cache",
    Array.isArray(kedua.isi.cache_diperbaiki) && kedua.isi.cache_diperbaiki.length === 0,
    JSON.stringify(kedua.isi.cache_diperbaiki),
  );

  const sesudah = await snapshot();
  const berubah = sesudah.filter((s) => {
    const lama = sebelum.find((b) => b.id === s.id);
    return !lama || lama.cache !== s.cache || lama.saldo !== s.saldo;
  });
  cek("data pelanggan tidak berubah setelah uji", berubah.length === 0,
    berubah.map((b) => b.nama).join(", "));
}

console.log(`\n=== ${lulus} LULUS, ${gagal} GAGAL ===`);
if (gagal > 0) process.exitCode = 1;
