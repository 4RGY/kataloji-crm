// ============================================================
// Harness Uji Paralel: SQLite vs Supabase
// ============================================================
// Memanggil HANDLER ASLI (src/lib/backend/{sqlite,supabase}/*.ts) dengan
// input identik, lalu membandingkan bentuk respons (status + JSON).
//
// Kenapa di level handler, bukan HTTP: route admin dijaga Supabase Auth.
// Membuat akun admin di Supabase produksi hanya demi uji = risiko yang
// tidak perlu. Handler sudah memisahkan auth (di dispatcher) dari data,
// jadi membandingkan handler = membandingkan perilaku data sebenarnya.
//
// Catatan model data (BUKAN bug):
//  - Supabase memakai id uuid, SQLite memakai id teks (PLG-0001). Jadi
//    pencocokan dilakukan lewat kunci bisnis: external_ref / kode_majoo.
//  - SQLite menghitung poin dari ledger_poin (FIFO). Supabase menyimpan
//    pelanggan.poin sebagai cache dari point_ledger; di produksi ledger
//    kosong sehingga poin tidak bisa dibandingkan 1:1.
//
// Jalankan:
//   npx tsx scripts/uji-paralel-backend.ts
//
// Keluar dengan kode 1 bila ada perbedaan.

import { readFileSync } from 'node:fs';

// ---- muat .env.local sebelum modul app diimpor ----
function muatEnv() {
  try {
    const isi = readFileSync('.env.local', 'utf-8');
    for (const baris of isi.split('\n')) {
      const t = baris.trim();
      if (t && !t.startsWith('#')) {
        const i = t.indexOf('=');
        if (i > 0) process.env[t.slice(0, i)] = t.slice(i + 1);
      }
    }
  } catch { /* biarkan env dari shell */ }
}
muatEnv();

// DB uji terpisah supaya baseline tidak tersentuh
process.env.DB_PATH = process.env.DB_PATH || 'd1/kataloji-uji.db';

import { bacaBackend, pakaiSqlite } from '../src/lib/backend/index';
import * as sqliteLog from '../src/lib/backend/sqlite/log-transaksi';
import * as supabaseLog from '../src/lib/backend/supabase/log-transaksi';
import * as sqliteCocok from '../src/lib/backend/sqlite/pencocokan';
import * as supabaseCocok from '../src/lib/backend/supabase/pencocokan';

type Respons = { kode: number; isi: unknown };

/** Baca NextResponse jadi bentuk polos yang bisa dibandingkan. */
async function bacaRespons(res: Response): Promise<Respons> {
  let isi: unknown;
  try {
    isi = await res.json();
  } catch {
    isi = await res.text();
  }
  return { kode: res.status, isi };
}

type Baris = Record<string, unknown>;

/**
 * Hanya baris dataset uji yang dibandingkan.
 * Supabase berisi data produksi asli (KITAPOS/...), SQLite uji dibangun dari
 * skema kosong. Membandingkan seluruh isi = membandingkan dataset, bukan kode.
 * Dataset uji ditandai external_ref EXT-* / kode majoo MJ-*.
 */
function barisUji(b: Baris): boolean {
  const ref = String(b.external_ref ?? '');
  const majoo = String(b.kode_majoo ?? b.kode_pelanggan_majoo ?? '');
  return ref.startsWith('EXT-') || majoo.startsWith('MJ-');
}

/** Ambil array transaksi dari bentuk respons apa pun. */
function ambilDaftar(isi: unknown): Baris[] {
  if (!isi || typeof isi !== 'object') return [];
  for (const nilai of Object.values(isi as Baris)) {
    if (Array.isArray(nilai) && nilai.length > 0 && typeof nilai[0] === 'object') {
      return nilai as Baris[];
    }
  }
  return [];
}

/**
 * Proyeksikan satu baris transaksi ke field yang bermakna bisnis,
 * memakai kunci bisnis (external_ref) bukan id backend.
 */
function proyeksi(b: Baris) {
  return {
    external_ref: b.external_ref ?? null,
    total: b.total ?? null,
    status_pencocokan: b.status_pencocokan ?? null,
    source: b.source ?? b.sumber ?? null,
    metode_bayar: b.metode_bayar ?? null,
    nama_pelanggan:
      (b.pelanggan as Baris | undefined)?.nama ?? b.nama_pelanggan ?? null,
  };
}

/** Bandingkan dua daftar dengan kunci external_ref. */
function bandingDaftar(label: string, sisi: 'sqlite' | 'supabase', a: Baris[], b: Baris[]) {
  const peta = (arr: Baris[]) => {
    const m = new Map<string, ReturnType<typeof proyeksi>>();
    for (const r of arr) {
      const p = proyeksi(r);
      const kunci = String(p.external_ref ?? 'TANPA-REF');
      m.set(kunci, p);
    }
    return m;
  };
  const ma = peta(a);
  const mb = peta(b);
  const semuaKunci = [...new Set([...ma.keys(), ...mb.keys()])].sort();
  const beda: string[] = [];
  for (const k of semuaKunci) {
    const va = ma.get(k);
    const vb = mb.get(k);
    if (JSON.stringify(va) !== JSON.stringify(vb)) {
      beda.push(`      ${k}\n        ${sisi}A: ${JSON.stringify(va)}\n        ${sisi}B: ${JSON.stringify(vb)}`);
    }
  }
  if (beda.length === 0) {
    console.log(`  ✓ ${label} (${semuaKunci.length} entitas cocok)`);
    return 0;
  }
  console.log(`  ✗ ${label} (${beda.length} beda dari ${semuaKunci.length})`);
  console.log(beda.slice(0, 4).join('\n'));
  return beda.length;
}

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI PARALEL: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  // ---- [1] Modul pemilih backend ASLI ----
  console.log('\n[1] Modul pemilih backend (src/lib/backend/index.ts)');
  const semula = process.env.DATA_BACKEND;
  for (const nilai of [undefined, 'sqlite', 'supabase', 'SQLITE', '  sqlite  ', 'ngawur']) {
    if (nilai === undefined) delete process.env.DATA_BACKEND;
    else process.env.DATA_BACKEND = nilai;
    console.log(`  DATA_BACKEND=${JSON.stringify(nilai)} -> ${bacaBackend()} (pakaiSqlite=${pakaiSqlite()})`);
  }
  if (semula === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = semula;

  // ---- [2] log-transaksi: daftar penuh ----
  console.log('\n[2] log-transaksi: daftar penuh');
  let beda = 0;
  const kosong = new Request('http://x/api/log-transaksi');
  const logS = await bacaRespons(await sqliteLog.handleGet(kosong));
  const logP = await bacaRespons(await supabaseLog.handleGet(kosong));
  beda += bandingDaftar('semua transaksi', 'sqlite', ambilDaftar(logS.isi).filter(barisUji), ambilDaftar(logP.isi).filter(barisUji));

  // ---- [3] log-transaksi: filter source ----
  console.log('\n[3] log-transaksi: filter source=crm_manual');
  const reqSumber = new Request('http://x/api/log-transaksi?source=crm_manual');
  const sumS = await bacaRespons(await sqliteLog.handleGet(reqSumber));
  const sumP = await bacaRespons(await supabaseLog.handleGet(reqSumber));
  const daftarS = ambilDaftar(sumS.isi).filter(barisUji);
  const daftarP = ambilDaftar(sumP.isi).filter(barisUji);
  const salahSumberS = daftarS.filter(r => proyeksi(r).source !== 'crm_manual').length;
  const salahSumberP = daftarP.filter(r => proyeksi(r).source !== 'crm_manual').length;
  console.log(`  sqlite  : ${daftarS.length} baris, ${salahSumberS} salah sumber`);
  console.log(`  supabase: ${daftarP.length} baris, ${salahSumberP} salah sumber`);
  beda += salahSumberS + salahSumberP;
  beda += bandingDaftar('source=crm_manual', 'sqlite', daftarS, daftarP);

  // ---- [4] log-transaksi: filter status ----
  console.log('\n[4] log-transaksi: filter status=terhubung');
  const reqStatus = new Request('http://x/api/log-transaksi?status=terhubung');
  const stS = await bacaRespons(await sqliteLog.handleGet(reqStatus));
  const stP = await bacaRespons(await supabaseLog.handleGet(reqStatus));
  const dsS = ambilDaftar(stS.isi).filter(barisUji);
  const dsP = ambilDaftar(stP.isi).filter(barisUji);
  const salahStatusS = dsS.filter(r => proyeksi(r).status_pencocokan !== 'terhubung').length;
  const salahStatusP = dsP.filter(r => proyeksi(r).status_pencocokan !== 'terhubung').length;
  console.log(`  sqlite  : ${dsS.length} baris, ${salahStatusS} salah status`);
  console.log(`  supabase: ${dsP.length} baris, ${salahStatusP} salah status`);
  beda += salahStatusS + salahStatusP;
  beda += bandingDaftar('status=terhubung', 'sqlite', dsS, dsP);

  // ---- [5] pencocokan: pelanggan (kunci bisnis kode_majoo) ----
  console.log('\n[5] pencocokan: daftar pelanggan');
  const cocokS = await bacaRespons(await sqliteCocok.handleGet());
  const cocokP = await bacaRespons(await supabaseCocok.handleGet());
  const daftarPelS = (cocokS.isi as { pelanggan?: Baris[] })?.pelanggan ?? [];
  const daftarPelP = (cocokP.isi as { pelanggan?: Baris[] })?.pelanggan ?? [];
  const kunciMajoo = (arr: Baris[]) =>
    arr.filter(r => r.kode_majoo).map(r => String(r.kode_majoo)).sort();
  const kmS = kunciMajoo(daftarPelS);
  const kmP = kunciMajoo(daftarPelP);
  if (JSON.stringify(kmS) === JSON.stringify(kmP)) {
    console.log(`  ✓ kode_majoo sama: ${kmS.join(', ')}`);
  } else {
    console.log(`  ✗ kode_majoo beda\n      sqlite  : ${kmS.join(', ')}\n      supabase: ${kmP.join(', ')}`);
    beda++;
  }
  const namaS = daftarPelS.filter(r => r.kode_majoo).map(r => `${r.kode_majoo}=${r.nama}`).sort();
  const namaP = daftarPelP.filter(r => r.kode_majoo).map(r => `${r.kode_majoo}=${r.nama}`).sort();
  if (JSON.stringify(namaS) === JSON.stringify(namaP)) {
    console.log(`  ✓ nama per kode_majoo sama`);
  } else {
    console.log(`  ✗ nama beda\n      sqlite  : ${namaS.join(', ')}\n      supabase: ${namaP.join(', ')}`);
    beda++;
  }
  console.log('  ℹ poin tidak dibandingkan: SQLite dari ledger FIFO, Supabase cache point_ledger (kosong di produksi)');

  console.log('\n───────────────────────────────────────');
  if (beda === 0) {
    console.log('✅ Semua perbandingan cocok');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
