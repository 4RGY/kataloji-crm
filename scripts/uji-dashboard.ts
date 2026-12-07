// ============================================================
// Uji Dashboard: SQLite vs Supabase (baca-saja)
// ============================================================
// Jalankan: npx tsx scripts/uji-dashboard.ts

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

import * as sqliteDash from '../src/lib/backend/sqlite/dashboard';
import * as supabaseDash from '../src/lib/backend/supabase/dashboard';

type Baris = Record<string, unknown>;
type Isi = { transaksi?: Baris[]; pelanggan?: Baris[]; ledger?: Baris[]; error?: string };

const kolom = (b?: Baris) => (b ? Object.keys(b).sort().join(',') : '(kosong)');

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI DASHBOARD: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteDash.handleGet();
  const resP = await supabaseDash.handleGet();
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  let beda = 0;
  for (const k of ['transaksi', 'pelanggan', 'ledger'] as const) {
    const s = isiS[k] ?? [];
    const p = isiP[k] ?? [];
    console.log(`\n[${k}] sqlite=${s.length} supabase=${p.length}`);
    console.log(`  kolom sqlite  : ${kolom(s[0])}`);
    console.log(`  kolom supabase: ${kolom(p[0])}`);
    if (s.length > 0 && p.length > 0 && kolom(s[0]) !== kolom(p[0])) beda++;
  }

  console.log('\n───────────────────────────────────────');
  if (resS.status === resP.status && beda === 0) {
    console.log('✅ Kedua backend mengembalikan bentuk yang sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
