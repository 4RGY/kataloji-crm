// ============================================================
// Uji CRUD Menu: SQLite vs Supabase
// ============================================================
// Memanggil handler ASLI kedua backend lalu membandingkan hasilnya.
// Memakai DB uji terpisah (DB_PATH) sehingga baseline tidak tersentuh.
//
// Jalankan: npx tsx scripts/uji-crud-menu.ts
// DB uji dibuat ulang lebih dulu:
//   python d1/init_db.py d1/kataloji-uji.db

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

import * as sqliteMenu from '../src/lib/backend/sqlite/menu';
import * as supabaseMenu from '../src/lib/backend/supabase/menu';

type Respons = { kode: number; isi: unknown };

async function baca(res: Response): Promise<Respons> {
  let isi: unknown;
  try { isi = await res.json(); } catch { isi = await res.text(); }
  return { kode: res.status, isi };
}

function req(body?: unknown, url = 'http://x/api/menu'): Request {
  return new Request(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI CRUD MENU: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  let beda = 0;
  const namaUji = `Menu Uji ${Date.now()}`;

  // ---- POST di kedua backend ----
  const postS = await baca(await sqliteMenu.handlePost(req({ nama: namaUji, harga: 15000, aktif: true })));
  const postP = await baca(await supabaseMenu.handlePost(req({ nama: namaUji, harga: 15000, aktif: true })));
  console.log('\n[POST]');
  console.log(`  sqlite  : ${postS.kode} ${JSON.stringify(postS.isi)}`);
  console.log(`  supabase: ${postP.kode} ${JSON.stringify(postP.isi)}`);
  if (postS.kode !== postP.kode) beda++;

  // ---- validasi harus sama-sama menolak ----
  const badS = await baca(await sqliteMenu.handlePost(req({ nama: '', harga: 0 })));
  const badP = await baca(await supabaseMenu.handlePost(req({ nama: '', harga: 0 })));
  console.log('\n[POST tidak valid -> harus 400]');
  console.log(`  sqlite  : ${badS.kode} ${JSON.stringify(badS.isi)}`);
  console.log(`  supabase: ${badP.kode} ${JSON.stringify(badP.isi)}`);
  if (badS.kode !== 400 || badP.kode !== 400) beda++;

  // ---- GET: cari baris uji di kedua backend ----
  const getS = await baca(await sqliteMenu.handleGet());
  const getP = await baca(await supabaseMenu.handleGet());
  const daftarS = ((getS.isi as { menu?: { nama: string }[] }).menu) ?? [];
  const daftarP = ((getP.isi as { menu?: { nama: string }[] }).menu) ?? [];
  const adaS = daftarS.some(m => m.nama === namaUji);
  const adaP = daftarP.some(m => m.nama === namaUji);
  console.log('\n[GET]');
  console.log(`  sqlite  : ${getS.kode}, ${daftarS.length} menu, baris uji ada=${adaS}`);
  console.log(`  supabase: ${getP.kode}, ${daftarP.length} menu, baris uji ada=${adaP}`);
  if (!adaS || !adaP) beda++;

  // ---- PATCH ----
  const idS = (postS.isi as { id?: string }).id;
  const idP = (postP.isi as { id?: string }).id;
  const patchS = idS
    ? await baca(await sqliteMenu.handlePatch(new Request('http://x/api/menu', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: idS, nama: namaUji + ' (edit)', harga: 20000, aktif: false }) })))
    : { kode: 0, isi: 'tanpa id' };
  const patchP = idP
    ? await baca(await supabaseMenu.handlePatch(new Request('http://x/api/menu', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: idP, nama: namaUji + ' (edit)', harga: 20000, aktif: false }) })))
    : { kode: 0, isi: 'tanpa id' };
  console.log('\n[PATCH]');
  console.log(`  sqlite  : ${patchS.kode} ${JSON.stringify(patchS.isi)}`);
  console.log(`  supabase: ${patchP.kode} ${JSON.stringify(patchP.isi)}`);
  if (patchS.kode !== patchP.kode) beda++;

  // ---- DELETE ----
  const delS = idS
    ? await baca(await sqliteMenu.handleDelete(new Request(`http://x/api/menu?id=${idS}`)))
    : { kode: 0, isi: 'tanpa id' };
  const delP = idP
    ? await baca(await supabaseMenu.handleDelete(new Request(`http://x/api/menu?id=${idP}`)))
    : { kode: 0, isi: 'tanpa id' };
  console.log('\n[DELETE]');
  console.log(`  sqlite  : ${delS.kode} ${JSON.stringify(delS.isi)}`);
  console.log(`  supabase: ${delP.kode} ${JSON.stringify(delP.isi)}`);
  if (delS.kode !== delP.kode) beda++;

  console.log('\n───────────────────────────────────────');
  if (beda === 0) {
    console.log('✅ Kedua backend berperilaku sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
