// ============================================================
// Uji Kasir: SQLite vs Supabase (baca + validasi)
// ============================================================
// Jalankan: npx tsx scripts/uji-kasir.ts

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

import * as sqliteKasir from '../src/lib/backend/sqlite/kasir';
import * as supabaseKasir from '../src/lib/backend/supabase/kasir';

type Baris = Record<string, unknown>;
type Isi = {
  menu?: Baris[]; kategori?: Baris[]; promo?: Baris[]; pengaturan?: Baris[];
  riwayat?: Baris[]; kasKecilHariIni?: number; error?: string;
};

const kolom = (b?: Baris) => (b ? Object.keys(b).sort().join(',') : '(kosong)');
const req = () => new Request('http://x/api/kasir');
const reqPost = (body: unknown) =>
  new Request('http://x/api/kasir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI KASIR: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteKasir.handleGet(req());
  const resP = await supabaseKasir.handleGet(req());
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  let beda = 0;
  for (const k of ['menu', 'kategori', 'promo', 'pengaturan', 'riwayat'] as const) {
    const s = isiS[k] ?? [];
    const p = isiP[k] ?? [];
    console.log(`\n[${k}] sqlite=${s.length} supabase=${p.length}`);
    console.log(`  kolom sqlite  : ${kolom(s[0])}`);
    console.log(`  kolom supabase: ${kolom(p[0])}`);
    if (s.length > 0 && p.length > 0 && kolom(s[0]) !== kolom(p[0])) beda++;
  }

  // Validasi POST harus sama: keranjang kosong -> 400.
  const kosongS = await sqliteKasir.handlePost(reqPost({ aksi: 'transaksi', items: [] }));
  const kosongP = await supabaseKasir.handlePost(reqPost({ aksi: 'transaksi', items: [] }));
  console.log(`\n[POST transaksi tanpa item] sqlite=${kosongS.status} supabase=${kosongP.status} (harus 400/400)`);
  if (kosongS.status !== 400 || kosongP.status !== 400) beda++;

  // Aksi tidak dikenal -> 400 di kedua backend.
  const asingS = await sqliteKasir.handlePost(reqPost({ aksi: 'ngawur' }));
  const asingP = await supabaseKasir.handlePost(reqPost({ aksi: 'ngawur' }));
  console.log(`[POST aksi ngawur]          sqlite=${asingS.status} supabase=${asingP.status} (harus 400/400)`);
  if (asingS.status !== 400 || asingP.status !== 400) beda++;

  // Kas kecil: SQLite belum punya tabelnya -> 501 jujur, Supabase menolak input kosong 400.
  const kasS = await sqliteKasir.handlePost(reqPost({ aksi: 'kas_kecil', nominal: 0 }));
  const kasP = await supabaseKasir.handlePost(reqPost({ aksi: 'kas_kecil', nominal: 0 }));
  console.log(`[POST kas kecil nominal 0]  sqlite=${kasS.status} supabase=${kasP.status}`);

  console.log('\n───────────────────────────────────────');
  if (resS.status === resP.status && beda === 0) {
    console.log('✅ Kedua backend berperilaku sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
