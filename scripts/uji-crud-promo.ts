// ============================================================
// Uji CRUD Promo: SQLite vs Supabase
// ============================================================
// Memanggil handler ASLI kedua backend lalu membandingkan hasilnya.
// Memakai DB uji terpisah (DB_PATH) sehingga baseline tidak tersentuh.
//
// Jalankan: npx tsx scripts/uji-crud-promo.ts

import { readFileSync } from 'node:fs';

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
  } catch { /* pakai env shell */ }
}
muatEnv();
process.env.DB_PATH = process.env.DB_PATH || 'd1/kataloji-uji.db';

import * as sqlitePromo from '../src/lib/backend/sqlite/promo';
import * as supabasePromo from '../src/lib/backend/supabase/promo';

type Respons = { kode: number; isi: unknown };

async function baca(res: Response): Promise<Respons> {
  let isi: unknown;
  try { isi = await res.json(); } catch { isi = await res.text(); }
  return { kode: res.status, isi };
}

function reqJson(body?: unknown): Request {
  return new Request('http://x/api/promo', {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function reqPatch(body: unknown): Request {
  return new Request('http://x/api/promo', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI CRUD PROMO: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  let beda = 0;
  const namaUji = `Promo Uji ${Date.now()}`;
  const contoh = { nama: namaUji, tipe: 'diskon_persen', nilai: 10, syarat_min: 25000, aktif: true };

  // ---- POST di kedua backend ----
  const postS = await baca(await sqlitePromo.handlePost(reqJson(contoh)));
  const postP = await baca(await supabasePromo.handlePost(reqJson(contoh)));
  console.log('\n[POST]');
  console.log(`  sqlite  : ${postS.kode} ${JSON.stringify(postS.isi)}`);
  console.log(`  supabase: ${postP.kode} ${JSON.stringify(postP.isi)}`);
  if (postS.kode !== postP.kode) beda++;

  // ---- validasi: diskon persen > 100 harus ditolak ----
  const badS = await baca(await sqlitePromo.handlePost(reqJson({ ...contoh, nilai: 150 })));
  const badP = await baca(await supabasePromo.handlePost(reqJson({ ...contoh, nilai: 150 })));
  console.log('\n[POST diskon 150% -> harus 400]');
  console.log(`  sqlite  : ${badS.kode} ${JSON.stringify(badS.isi)}`);
  console.log(`  supabase: ${badP.kode} ${JSON.stringify(badP.isi)}`);
  if (badS.kode !== 400 || badP.kode !== 400) beda++;

  // ---- GET ----
  const getS = await baca(await sqlitePromo.handleGet());
  const getP = await baca(await supabasePromo.handleGet());
  const daftarS = ((getS.isi as { promo?: { nama: string }[] }).promo) ?? [];
  const daftarP = ((getP.isi as { promo?: { nama: string }[] }).promo) ?? [];
  const adaS = daftarS.some(p => p.nama === namaUji);
  const adaP = daftarP.some(p => p.nama === namaUji);
  console.log('\n[GET]');
  console.log(`  sqlite  : ${getS.kode}, ${daftarS.length} promo, baris uji ada=${adaS}`);
  console.log(`  supabase: ${getP.kode}, ${daftarP.length} promo, baris uji ada=${adaP}`);
  if (!adaS || !adaP) beda++;

  // ---- PATCH ----
  const idS = (postS.isi as { id?: string }).id;
  const idP = (postP.isi as { id?: string }).id;
  const patchS = idS
    ? await baca(await sqlitePromo.handlePatch(reqPatch({ ...contoh, id: idS, nama: namaUji + ' (edit)', nilai: 20 })))
    : { kode: 0, isi: 'tanpa id' };
  const patchP = idP
    ? await baca(await supabasePromo.handlePatch(reqPatch({ ...contoh, id: idP, nama: namaUji + ' (edit)', nilai: 20 })))
    : { kode: 0, isi: 'tanpa id' };
  console.log('\n[PATCH]');
  console.log(`  sqlite  : ${patchS.kode} ${JSON.stringify(patchS.isi)}`);
  console.log(`  supabase: ${patchP.kode} ${JSON.stringify(patchP.isi)}`);
  if (patchS.kode !== patchP.kode) beda++;

  // ---- DELETE ----
  const delS = idS
    ? await baca(await sqlitePromo.handleDelete(new Request(`http://x/api/promo?id=${idS}`)))
    : { kode: 0, isi: 'tanpa id' };
  const delP = idP
    ? await baca(await supabasePromo.handleDelete(new Request(`http://x/api/promo?id=${idP}`)))
    : { kode: 0, isi: 'tanpa id' };
  console.log('\n[DELETE]');
  console.log(`  sqlite  : ${delS.kode} ${JSON.stringify(delS.isi)}`);
  console.log(`  supabase: ${delP.kode} ${JSON.stringify(delP.isi)}`);
  if (delS.kode !== delP.kode) beda++;

  // ---- DELETE id tidak ada -> harus sama-sama 404 ----
  const nfS = await baca(await sqlitePromo.handleDelete(new Request('http://x/api/promo?id=TIDAK-ADA')));
  const nfP = await baca(await supabasePromo.handleDelete(new Request('http://x/api/promo?id=TIDAK-ADA')));
  console.log('\n[DELETE id tidak ada -> harus 404]');
  console.log(`  sqlite  : ${nfS.kode} ${JSON.stringify(nfS.isi)}`);
  console.log(`  supabase: ${nfP.kode} ${JSON.stringify(nfP.isi)}`);
  if (nfS.kode !== 404 || nfP.kode !== 404) beda++;

  console.log('\n───────────────────────────────────────');
  if (beda === 0) {
    console.log('✅ Kedua backend berperilaku sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
