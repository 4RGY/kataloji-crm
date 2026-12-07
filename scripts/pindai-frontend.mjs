#!/usr/bin/env node
// Pindai halaman dashboard: mana yang masih query DATA langsung ke Supabase
// (bukan lewat /api), dan mana yang hanya memakai Supabase untuk AUTH.
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const AKAR = 'src/app/(dashboard)';

function berkasTsx(dir) {
  const hasil = [];
  for (const nama of readdirSync(dir)) {
    const p = join(dir, nama);
    if (statSync(p).isDirectory()) hasil.push(...berkasTsx(p));
    else if (nama.endsWith('.tsx') || nama.endsWith('.ts')) hasil.push(p);
  }
  return hasil;
}

// Tabel data bisnis yang seharusnya lewat /api (auth tetap Supabase)
const TABEL_DATA = [
  'transaksi', 'pelanggan', 'menu', 'promo', 'pengaturan', 'kampanye',
  'point_ledger', 'ledger_poin', 'staf', 'profile',
];

const baris = [];
for (const f of berkasTsx(AKAR)) {
  const isi = readFileSync(f, 'utf-8');
  const queryData = [];
  for (const m of isi.matchAll(/\.from\(\s*["'`]([a-z_]+)["'`]/g)) {
    queryData.push(m[1]);
  }
  const rpc = [...isi.matchAll(/\.rpc\(\s*["'`]([a-z_]+)["'`]/g)].map(m => `rpc:${m[1]}`);
  const lewatApi = /fetch\(\s*[`"']\/api\//.test(isi);
  const pakaiAuth = /auth\.getUser|auth\.getSession/.test(isi);

  const dataLangsung = [...queryData, ...rpc].filter(t => {
    const nama = t.replace(/^rpc:/, '');
    // profile dipakai untuk AUTH/role, bukan data bisnis
    if (nama === 'profile') return false;
    return TABEL_DATA.includes(nama) || rpc.includes(t);
  });

  if (dataLangsung.length > 0) {
    baris.push(`DATA LANGSUNG  ${f}\n                 ${[...new Set(dataLangsung)].join(', ')}`);
  } else if (lewatApi) {
    baris.push(`lewat API      ${f}${pakaiAuth ? ' (auth tetap Supabase)' : ''}`);
  } else if (pakaiAuth) {
    baris.push(`auth saja      ${f}`);
  }
}

console.log(baris.join('\n'));
console.log('\n──────────────');
console.log('halaman dengan query DATA langsung :', baris.filter(b => b.startsWith('DATA')).length);
console.log('halaman lewat API                 :', baris.filter(b => b.startsWith('lewat')).length);
console.log('halaman auth saja                 :', baris.filter(b => b.startsWith('auth')).length);
