// ============================================================
// Uji Pelanggan: SQLite vs Supabase (baca-saja)
// ============================================================
// Jalankan: npx tsx scripts/uji-pelanggan.ts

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

import * as sqlitePel from '../src/lib/backend/sqlite/pelanggan';
import * as supabasePel from '../src/lib/backend/supabase/pelanggan';

type Baris = Record<string, unknown>;
type Isi = { pelanggan?: Baris[]; transaksi?: Baris[]; arsipSiap?: boolean; error?: string };

const kolom = (b?: Baris) => (b ? Object.keys(b).sort().join(',') : '(kosong)');
const req = (q = '') => new Request(`http://x/api/pelanggan${q}`);

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  UJI PELANGGAN: SQLite vs Supabase');
  console.log('═══════════════════════════════════════');

  const resS = await sqlitePel.handleGet(req());
  const resP = await supabasePel.handleGet(req());
  const isiS = (await resS.json()) as Isi;
  const isiP = (await resP.json()) as Isi;

  let beda = 0;
  for (const k of ['pelanggan', 'transaksi'] as const) {
    const s = isiS[k] ?? [];
    const p = isiP[k] ?? [];
    console.log(`\n[${k}] sqlite=${s.length} supabase=${p.length}`);
    console.log(`  kolom sqlite  : ${kolom(s[0])}`);
    console.log(`  kolom supabase: ${kolom(p[0])}`);
    if (s.length > 0 && p.length > 0 && kolom(s[0]) !== kolom(p[0])) beda++;
  }
  console.log(`\narsipSiap sqlite=${isiS.arsipSiap} supabase=${isiP.arsipSiap}`);

  // cek_whatsapp: tiap backend diuji dengan nomor miliknya SENDIRI.
  // Jangan menyeberangkan nomor antar backend: daftar pelanggan kedua sisi
  // memang berbeda isinya, dan uji tidak boleh bergantung pada data uji
  // yang kebetulan sama di dua tempat.
  const nomorS = String((isiS.pelanggan?.[0]?.whatsapp) ?? '');
  const nomorP = String((isiP.pelanggan?.[0]?.whatsapp) ?? '');
  const cekS = await sqlitePel.handleGet(req(`?cek_whatsapp=${encodeURIComponent(nomorS)}`));
  const cekP = await supabasePel.handleGet(req(`?cek_whatsapp=${encodeURIComponent(nomorP)}`));
  console.log(`\n[cek_whatsapp nomor terdaftar] sqlite=${cekS.status} supabase=${cekP.status} (harus 409/409)`);
  console.log(`  nomor sqlite  : ${nomorS}`);
  console.log(`  nomor supabase: ${nomorP}`);
  if (cekS.status !== 409 || cekP.status !== 409) beda++;

  // Nomor yang sama harus 409 di KEDUA backend bila memang ada di keduanya.
  const nomorBersama = (isiS.pelanggan ?? [])
    .map((p) => String(p.whatsapp ?? ''))
    .find((n) => (isiP.pelanggan ?? []).some((p) => String(p.whatsapp ?? '') === n));
  if (nomorBersama) {
    const a = await sqlitePel.handleGet(req(`?cek_whatsapp=${encodeURIComponent(nomorBersama)}`));
    const b = await supabasePel.handleGet(req(`?cek_whatsapp=${encodeURIComponent(nomorBersama)}`));
    console.log(`[cek_whatsapp nomor di dua backend] sqlite=${a.status} supabase=${b.status} (harus 409/409)`);
    if (a.status !== 409 || b.status !== 409) beda++;
  } else {
    console.log('[cek_whatsapp nomor di dua backend] dilewati: tidak ada nomor yang sama di kedua sisi');
  }

  const cekBaruS = await sqlitePel.handleGet(req('?cek_whatsapp=629999999999'));
  const cekBaruP = await supabasePel.handleGet(req('?cek_whatsapp=629999999999'));
  console.log(`[cek_whatsapp nomor baru]     sqlite=${cekBaruS.status} supabase=${cekBaruP.status} (harus 200/200)`);
  if (cekBaruS.status !== 200 || cekBaruP.status !== 200) beda++;

  // PATCH aksi tidak dikenal harus 400 di kedua backend.
  const patchBad = (id: string) =>
    new Request('http://x/api/pelanggan', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, aksi: 'salah' }),
    });
  const idS = String(isiS.pelanggan?.[0]?.id ?? '');
  const idP = String(isiP.pelanggan?.[0]?.id ?? '');
  const pS = await sqlitePel.handlePatch(patchBad(idS));
  const pP = await supabasePel.handlePatch(patchBad(idP));
  console.log(`\n[PATCH aksi salah] sqlite=${pS.status} supabase=${pP.status} (harus 400/400)`);
  if (pS.status !== 400 || pP.status !== 400) beda++;

  console.log('\n───────────────────────────────────────');
  if (resS.status === resP.status && beda === 0) {
    console.log('✅ Kedua backend berperilaku sama');
    process.exit(0);
  }
  console.log(`❌ ${beda} perbedaan`);
  process.exit(1);
}

main();
