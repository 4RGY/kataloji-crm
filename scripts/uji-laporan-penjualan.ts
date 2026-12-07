// ============================================================
// Uji Laporan Penjualan: SQLite vs Supabase (baca-saja)
// ============================================================
// Jalankan: npx tsx scripts/uji-laporan-penjualan.ts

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

import * as sqliteLap from '../src/lib/backend/sqlite/laporan-penjualan';
import * as supabaseLap from '../src/lib/backend/supabase/laporan-penjualan';

type Isi = { transaksi?: Record<string, unknown>[]; terpotong?: boolean; error?: string };

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI LAPORAN PENJUALAN: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteLap.handleGet();
  const resP = await supabaseLap.handleGet();
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  const barisS = isiS.transaksi ?? [];
  const barisP = isiP.transaksi ?? [];

  console.log(`\nsqlite  : ${resS.status}, ${barisS.length} baris, terpotong=${isiS.terpotong}`);
  console.log(`supabase: ${resP.status}, ${barisP.length} baris, terpotong=${isiP.terpotong}`);

  const kolom = (b?: Record<string, unknown>) => (b ? Object.keys(b).sort().join(',') : '(kosong)');
  console.log(`\nkolom sqlite  : ${kolom(barisS[0])}`);
  console.log(`kolom supabase: ${kolom(barisP[0])}`);

  const urutS = barisS.every((b, i) => i === 0 || String(barisS[i - 1].created_at) >= String(b.created_at));
  const urutP = barisP.every((b, i) => i === 0 || String(barisP[i - 1].created_at) >= String(b.created_at));
  console.log(`urut menurun sqlite=${urutS}, supabase=${urutP}`);

  const adaKolomWajib = barisS.every(
    (b) => 'poin_dipakai' in b && 'source' in b && 'total' in b && 'diskon' in b,
  );
  console.log(`sqlite punya poin_dipakai/source/total/diskon: ${adaKolomWajib}`);

  const sama = resS.status === resP.status && kolom(barisS[0]) === kolom(barisP[0]);
  console.log('\n───────────────────────────────────────');
  if (sama && urutS && urutP && adaKolomWajib) {
    console.log('✅ Kedua backend mengembalikan bentuk yang sama');
    process.exit(0);
  }
  console.log('❌ Ada perbedaan');
  process.exit(1);
}

main();
