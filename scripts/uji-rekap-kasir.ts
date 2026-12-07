// ============================================================
// Uji Rekap Kasir: SQLite vs Supabase (baca-saja)
// ============================================================
// Memanggil handler ASLI kedua backend lalu membandingkan bentuk respons.
//
// Jalankan: npx tsx scripts/uji-rekap-kasir.ts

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

import * as sqliteRekap from '../src/lib/backend/sqlite/rekap-kasir';
import * as supabaseRekap from '../src/lib/backend/supabase/rekap-kasir';

const req = () => new Request('http://x/api/rekap-kasir');

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI REKAP KASIR: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteRekap.handleGet(req());
  const resP = await supabaseRekap.handleGet(req());
  const isiS = (await resS.json()) as { transaksi?: Record<string, unknown>[] };
  const isiP = (await resP.json()) as { transaksi?: Record<string, unknown>[] };

  const barisS = isiS.transaksi ?? [];
  const barisP = isiP.transaksi ?? [];

  console.log(`\nsqlite  : ${resS.status}, ${barisS.length} transaksi`);
  console.log(`supabase: ${resP.status}, ${barisP.length} transaksi`);

  // Kunci perbandingan: KOLOM yang dikirim harus sama persis di kedua backend.
  const kolomS = barisS[0] ? Object.keys(barisS[0]).sort().join(',') : '(kosong)';
  const kolomP = barisP[0] ? Object.keys(barisP[0]).sort().join(',') : '(kosong)';
  console.log(`\nkolom sqlite  : ${kolomS}`);
  console.log(`kolom supabase: ${kolomP}`);

  // Urutan harus menurun berdasarkan created_at.
  const urutS = barisS.every((b, i) => i === 0 || String(barisS[i - 1].created_at) >= String(b.created_at));
  const urutP = barisP.every((b, i) => i === 0 || String(barisP[i - 1].created_at) >= String(b.created_at));
  console.log(`urut menurun sqlite=${urutS}, supabase=${urutP}`);

  // Filter tanggal harus benar-benar menyaring.
  const resFilter = await sqliteRekap.handleGet(
    new Request('http://x/api/rekap-kasir?dari=2099-01-01'),
  );
  const isiFilter = (await resFilter.json()) as { transaksi?: unknown[] };
  const jumlahFilter = (isiFilter.transaksi ?? []).length;
  console.log(`filter dari=2099-01-01 -> ${jumlahFilter} baris (harus 0)`);

  const sama = resS.status === resP.status && kolomS === kolomP;
  console.log('\n───────────────────────────────────────');
  if (sama && urutS && urutP && jumlahFilter === 0) {
    console.log('✅ Kedua backend mengembalikan bentuk yang sama');
    process.exit(0);
  }
  console.log('❌ Ada perbedaan');
  process.exit(1);
}

main();
