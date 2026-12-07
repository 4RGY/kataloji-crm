// ============================================================
// Uji Analitik: SQLite vs Supabase (baca-saja)
// ============================================================
// Jalankan: npx tsx scripts/uji-analitik.ts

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

import * as sqliteAna from '../src/lib/backend/sqlite/analitik';
import * as supabaseAna from '../src/lib/backend/supabase/analitik';

type Baris = Record<string, unknown>;
type Isi = { transaksi?: Baris[]; pelanggan?: Baris[]; penukaran?: Baris[]; error?: string };

const kolom = (b?: Baris) => (b ? Object.keys(b).sort().join(',') : '(kosong)');

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI ANALITIK: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteAna.handleGet();
  const resP = await supabaseAna.handleGet();
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  const bagian: (keyof Isi)[] = ['transaksi', 'pelanggan', 'penukaran'];
  let beda = 0;

  for (const k of bagian) {
    const s = (isiS[k] as Baris[]) ?? [];
    const p = (isiP[k] as Baris[]) ?? [];
    console.log(`\n[${k}] sqlite=${s.length} supabase=${p.length}`);
    console.log(`  kolom sqlite  : ${kolom(s[0])}`);
    console.log(`  kolom supabase: ${kolom(p[0])}`);
    if (kolom(s[0]) !== kolom(p[0])) beda++;
  }

  // penukaran di SQLite harus hanya jenis tukar dengan poin_keluar > 0
  const tukar = (isiS.penukaran ?? []) as Baris[];
  const tukarValid = tukar.every((b) => Number(b.poin_keluar) > 0);
  console.log(`\nsemua penukaran sqlite poin_keluar > 0: ${tukarValid}`);
  if (!tukarValid) beda++;

  console.log('\n───────────────────────────────────────');
  if (resS.status === resP.status && beda === 0) {
    console.log('✅ Kedua backend mengembalikan bentuk yang sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
