// ============================================================
// Uji Loyalitas: SQLite vs Supabase (baca-saja)
// ============================================================
// Memanggil handler ASLI kedua backend lalu membandingkan bentuk respons.
//
// Jalankan: npx tsx scripts/uji-loyalitas.ts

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

import * as sqliteLoy from '../src/lib/backend/sqlite/loyalitas';
import * as supabaseLoy from '../src/lib/backend/supabase/loyalitas';

type Ledger = Record<string, unknown>;
type Isi = { ledger?: Ledger[]; pelanggan?: Record<string, unknown>[] };

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI LOYALITAS: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqliteLoy.handleGet();
  const resP = await supabaseLoy.handleGet();
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  const ledS = isiS.ledger ?? [];
  const ledP = isiP.ledger ?? [];
  const pelS = isiS.pelanggan ?? [];
  const pelP = isiP.pelanggan ?? [];

  console.log(`\nledger    sqlite=${ledS.length}  supabase=${ledP.length}`);
  console.log(`pelanggan sqlite=${pelS.length}  supabase=${pelP.length}`);

  const kolom = (b: Ledger | undefined) => (b ? Object.keys(b).sort().join(',') : '(kosong)');
  console.log(`\nkolom ledger sqlite  : ${kolom(ledS[0])}`);
  console.log(`kolom ledger supabase: ${kolom(ledP[0])}`);

  const kolomPel = (b: Record<string, unknown> | undefined) =>
    b ? Object.keys(b).sort().join(',') : '(kosong)';
  console.log(`kolom pelanggan sqlite  : ${kolomPel(pelS[0])}`);
  console.log(`kolom pelanggan supabase: ${kolomPel(pelP[0])}`);

  // Konsistensi turunan: sisa harus sama dengan akumulasi masuk - keluar
  // per baris tidak mungkin dicek tanpa urutan kronologis, tapi setidaknya
  // tipe angkanya harus angka dan bukan undefined.
  const tipeAngka = ledS.every(
    (b) => typeof b.poin_masuk === 'number' && typeof b.poin_keluar === 'number' && typeof b.sisa === 'number',
  );
  console.log(`\nsemua baris sqlite punya poin_masuk/poin_keluar/sisa numerik: ${tipeAngka}`);

  const urutS = ledS.every((b, i) => i === 0 || String(ledS[i - 1].created_at) >= String(b.created_at));
  const urutP = ledP.every((b, i) => i === 0 || String(ledP[i - 1].created_at) >= String(b.created_at));
  console.log(`urut menurun sqlite=${urutS}, supabase=${urutP}`);

  const sama =
    resS.status === resP.status &&
    kolom(ledS[0]) === kolom(ledP[0]) &&
    kolomPel(pelS[0]) === kolomPel(pelP[0]);

  console.log('\n───────────────────────────────────────');
  if (sama && tipeAngka && urutS && urutP) {
    console.log('✅ Kedua backend mengembalikan bentuk yang sama');
    process.exit(0);
  }
  console.log('❌ Ada perbedaan');
  process.exit(1);
}

main();
