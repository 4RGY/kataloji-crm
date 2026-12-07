// ============================================================
// Uji Campaign: SQLite vs Supabase (baca + tulis terkendali)
// ============================================================
// Jalankan: npx tsx scripts/uji-campaign.ts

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

import * as sqliteCam from '../src/lib/backend/sqlite/campaign';
import * as supabaseCam from '../src/lib/backend/supabase/campaign';

type Baris = Record<string, unknown>;
type Isi = { pelanggan?: Baris[]; transaksi?: Baris[]; ledger?: Baris[]; terkirim?: Baris[]; tabelSiap?: boolean; error?: string };

const kolom = (b?: Baris) => (b ? Object.keys(b).sort().join(',') : '(kosong)');

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI CAMPAIGN: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteCam.handleGet();
  const resP = await supabaseCam.handleGet();
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  let beda = 0;
  for (const k of ['pelanggan', 'transaksi', 'ledger', 'terkirim'] as const) {
    const s = isiS[k] ?? [];
    const p = isiP[k] ?? [];
    console.log(`\n[${k}] sqlite=${s.length} supabase=${p.length}`);
    console.log(`  kolom sqlite  : ${kolom(s[0])}`);
    console.log(`  kolom supabase: ${kolom(p[0])}`);
    if (s.length > 0 && p.length > 0 && kolom(s[0]) !== kolom(p[0])) beda++;
  }
  console.log(`\ntabelSiap sqlite=${isiS.tabelSiap} supabase=${isiP.tabelSiap}`);

  // Validasi POST: masukan tidak lengkap harus ditolak 400 di kedua backend.
  const reqKosong = () =>
    new Request('http://x/api/campaign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segmen: 'ultah' }),
    });
  const postS = await sqliteCam.handlePost(reqKosong());
  const postP = await supabaseCam.handlePost(reqKosong());
  console.log(`\n[POST tanpa pelanggan_id] sqlite=${postS.status} supabase=${postP.status} (harus 400/400)`);
  if (postS.status !== 400 || postP.status !== 400) beda++;

  console.log('\n───────────────────────────────────────');
  if (resS.status === resP.status && beda === 0) {
    console.log('✅ Kedua backend berperilaku sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
