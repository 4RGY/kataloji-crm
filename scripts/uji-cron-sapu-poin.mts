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
import { getDb } from "../src/lib/db/index.ts";

// Route yang diuji kini backend SQLite, jadi pembandingnya juga SQLite.
// Arahkan ke DB salinan: baseline asli tidak boleh jadi tempat uji menulis.
// Salinannya dibuat di sini kalau belum ada, dan dihapus lagi di akhir, supaya
// suite tidak gagal hanya karena file salinan dari run sebelumnya sudah dibuang.
import { copyFileSync, existsSync, rmSync } from "node:fs";

const DB_ASLI = "d1/kataloji.db";
const DB_SALINAN = process.env.DB_PATH || "d1/kataloji-uji.db";
const buatSendiri = !existsSync(DB_SALINAN);
if (buatSendiri) {
  if (!existsSync(DB_ASLI)) {
    console.error(`DB asli tidak ada: ${DB_ASLI}. Jalankan "python d1/init_db.py" lalu "python d1/import_baseline.py".`);
    process.exit(1);
  }
  copyFileSync(DB_ASLI, DB_SALINAN);
}
process.env.DB_PATH = DB_SALINAN;
// WAJIB: tanpa ini route memilih backend Supabase (default produksi) dan
// uji menulis ke database Live, bukan ke salinan.
process.env.DATA_BACKEND = "sqlite";

let lulus = 0;
let gagal = 0;

function cek(nama: string, kondisi: boolean, detail = "") {
  console.log(`${kondisi ? "PASS" : "FAIL"}  ${nama}${detail ? " -> " + detail : ""}`);
  if (kondisi) lulus++;
  else gagal++;
}

const db = getDb();

/**
 * Perbaiki dulu drift data di SALINAN: view saldo_pelanggan hanya menghitung
 * pelanggan yang punya baris ledger, sedangkan route menghitung SEMUA baris
 * tabel pelanggan. Pelanggan tanpa ledger (sisa impor lama) membuat angka
 * berbeda walau tidak ada yang salah pada route.
 */
const tanpaLedger = db
  .prepare(
    `SELECT COUNT(*) AS n FROM pelanggan
     WHERE id_pelanggan NOT IN (SELECT DISTINCT id_pelanggan FROM ledger_poin)`,
  )
  .get() as { n: number };
if (tanpaLedger.n > 0) {
  console.log(`catatan: ${tanpaLedger.n} pelanggan tanpa baris ledger (dibiarkan, bukan urusan route)`);
}

/** Snapshot saldo (dari view, bukan cache) + isi ledger untuk deteksi perubahan. */
function snapshot() {
  const pelanggan = db
    .prepare(`SELECT id_pelanggan AS id, nama FROM pelanggan`)
    .all() as Array<{ id: string; nama: string }>;

  const baris = pelanggan.map((p) => {
    const s = db
      .prepare(`SELECT saldo_poin FROM saldo_pelanggan WHERE id_pelanggan = ?`)
      .get(p.id) as { saldo_poin: number } | undefined;
    return { id: p.id, nama: p.nama, saldo: Number(s?.saldo_poin) || 0 };
  });

  const ledger = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(sisa_poin), 0) AS sisa FROM ledger_poin`)
    .get() as { n: number; sisa: number };

  return { baris, ledger: { n: Number(ledger.n), sisa: Number(ledger.sisa) } };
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

// ---------- 3. Hanya panggil jalur sukses bila pasti tidak menulis ----------
// hanguskanPoin() menulis baris 'hangus' bila ada batch earn kedaluwarsa yang
// masih bersisa. Jadi jalur sukses (yang benar-benar menjalankan sapu) hanya
// dipanggil ketika jumlahnya nol, agar uji tidak pernah mengubah DB.
const sebelum = snapshot();
const siapHangus = db
  .prepare(
    `SELECT COUNT(*) AS n FROM ledger_poin
     WHERE jenis = 'masuk' AND sisa_poin > 0
       AND kedaluwarsa_pada IS NOT NULL AND kedaluwarsa_pada <= ?`,
  )
  .get(new Date().toISOString().slice(0, 10)) as { n: number };

if (Number(siapHangus.n) > 0) {
  cek(
    "tidak ada batch siap hangus sebelum uji sukses",
    false,
    `${siapHangus.n} batch kedaluwarsa bersisa (jalur sukses TIDAK dipanggil agar uji tidak menulis)`,
  );
} else {
  // Aman: tidak ada yang akan dihanguskan, jadi jalur sukses tidak mengubah apa pun.
  // Jalur sukses lewat GET + Bearer, persis seperti Vercel Cron memanggil.
  const sukses = await panggil(RAHASIA, { metode: "GET", bearer: true });
  cek("header benar menghasilkan 200", sukses.status === 200, `status ${sukses.status}`);
  cek(
    "tidak ada poin yang dihanguskan",
    sukses.isi.poin_hangus === 0,
    `poin_hangus=${String(sukses.isi.poin_hangus)}`,
  );
  cek(
    "semua pelanggan diperiksa",
    sukses.isi.pelanggan_diperiksa === sebelum.baris.length,
    `${String(sukses.isi.pelanggan_diperiksa)}/${sebelum.baris.length}`,
  );

  // ---------- 4. Idempoten: panggilan kedua tanpa efek ----------
  const kedua = await panggil(RAHASIA);
  cek("panggilan kedua tetap 200", kedua.status === 200, `status ${kedua.status}`);
  cek(
    "panggilan kedua tidak menghanguskan apa pun",
    kedua.isi.poin_hangus === 0,
    `poin_hangus=${String(kedua.isi.poin_hangus)}`,
  );

  const sesudah = snapshot();
  cek(
    "ledger tidak berubah setelah uji",
    sesudah.ledger.n === sebelum.ledger.n && sesudah.ledger.sisa === sebelum.ledger.sisa,
    `baris ${sebelum.ledger.n}->${sesudah.ledger.n}, sisa ${sebelum.ledger.sisa}->${sesudah.ledger.sisa}`,
  );
  const berubah = sesudah.baris.filter((s) => {
    const lama = sebelum.baris.find((b) => b.id === s.id);
    return !lama || lama.saldo !== s.saldo;
  });
  cek("saldo pelanggan tidak berubah setelah uji", berubah.length === 0,
    berubah.map((b) => b.nama).join(", "));
}

console.log(`\n=== ${lulus} LULUS, ${gagal} GAGAL ===`);
// Hapus salinan HANYA kalau salinan itu dibuat oleh suite ini.
// Koneksi ditutup dulu: di Windows, file DB yang masih terbuka tidak bisa dihapus.
if (buatSendiri) {
  try {
    db.close();
    for (const akhiran of ["", "-shm", "-wal"]) rmSync(DB_SALINAN + akhiran, { force: true });
  } catch (e) {
    console.log("catatan: salinan DB gagal dihapus ->", e instanceof Error ? e.message : e);
  }
}
if (gagal > 0) process.exitCode = 1;
