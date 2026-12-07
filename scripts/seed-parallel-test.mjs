#!/usr/bin/env node
// Seed data deterministik untuk uji paralel SQLite vs Supabase.
// PENTING: schema kedua backend beda nama kolom. Script ini menulis
// representasi yang setara ke masing-masing backend sesuai schema aslinya.
//
//   SQLite  : pelanggan(id_pelanggan, nomor_whatsapp, ...) + ledger_poin + pengguna
//   Supabase: pelanggan(id, whatsapp, poin, created_at, updated_at)
//             transaksi(id, pelanggan_id, source, created_at, dicatat_oleh, ...)
//             profile(id, nama, role)  -- auth tetap Supabase Auth
//
// Jalankan: node scripts/seed-parallel-test.mjs

import { createClient } from '@supabase/supabase-js';
import Database from 'better-sqlite3';
import { readFileSync } from 'fs';

// ====== LOAD .env.local ======
function loadEnv() {
  try {
    const content = readFileSync('.env.local', 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.slice(0, eqIdx);
          const val = trimmed.slice(eqIdx + 1);
          process.env[key] = val;
        }
      }
    }
  } catch {}
}
loadEnv();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
// DB uji terpisah: salinan baseline, bukan berkas asli.
// Ledger poin bersifat append-only (trigger menolak DELETE), jadi seed
// memakai INSERT OR IGNORE dengan ID tetap agar idempoten.
const SQLITE_PATH = process.env.DB_PATH || 'd1/kataloji-uji.db';

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('❌ Env Supabase tidak lengkap');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const sqlite = new Database(SQLITE_PATH);

const NOW = '2025-06-01T08:00:00.000Z';
const KEDALUWARSA = '2026-06-01T00:00:00.000Z';

// ====== DATA UJI (konsep sama, ID beda-format per backend) ======
// Supabase memakai kolom id bertipe uuid, jadi setiap entitas punya
// UUID tetap (deterministik) di samping ID teks untuk SQLite.
const UUID_PELANGGAN = {
  'PLG-TEST-001': '11111111-1111-4111-8111-111111111111',
  'PLG-TEST-002': '22222222-2222-4222-8222-222222222222',
  'PLG-TEST-003': '33333333-3333-4333-8333-333333333333',
};
const UUID_TRANSAKSI = {
  'TRX-TEST-001': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'TRX-TEST-002': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'TRX-TEST-003': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  'TRX-TEST-004': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
};

const PELANGGAN = [
  { id: 'PLG-TEST-001', nama: 'Budi Santoso', wa: '6281234567890', majoo: 'MJ-001', poin: 150 },
  { id: 'PLG-TEST-002', nama: 'Siti Rahayu', wa: '6281234567891', majoo: 'MJ-002', poin: 75 },
  { id: 'PLG-TEST-003', nama: 'Ahmad Fauzi', wa: '6281234567892', majoo: 'MJ-003', poin: 200 },
];

// Status mengikuti aturan produksi Supabase (trigger hitung_poin_transaksi):
//  - source='majoo_import' + kode_pelanggan_majoo terisi -> 'terhubung'
//  - source lain -> 'terhubung' bila ada pelanggan
// Karena itu tiap transaksi membawa kode_majoo pelanggannya.
const TRANSAKSI = [
  { id: 'TRX-TEST-001', pelanggan: 'PLG-TEST-001', total: 50000, status: 'terhubung', sumber: 'crm_manual', ref: 'EXT-001', waktu: '2025-01-15T10:00:00.000Z' },
  { id: 'TRX-TEST-002', pelanggan: 'PLG-TEST-001', total: 75000, status: 'terhubung', sumber: 'majoo_import', ref: 'EXT-002', waktu: '2025-01-16T11:00:00.000Z' },
  { id: 'TRX-TEST-003', pelanggan: 'PLG-TEST-002', total: 30000, status: 'terhubung', sumber: 'crm_manual', ref: 'EXT-003', waktu: '2025-01-17T12:00:00.000Z' },
  { id: 'TRX-TEST-004', pelanggan: 'PLG-TEST-003', total: 100000, status: 'terhubung', sumber: 'crm_manual', ref: 'EXT-004', waktu: '2025-01-18T13:00:00.000Z' },
];
const MAJOO_PELANGGAN = { 'PLG-TEST-001': 'MJ-001', 'PLG-TEST-002': 'MJ-002', 'PLG-TEST-003': 'MJ-003' };

// ====== SQLITE ======
function seedSQLite() {
  console.log('🌱 Seeding SQLite (uji):', SQLITE_PATH);

  // Bersihkan baris uji lama supaya nilai baru benar-benar dipakai.
  // Ledger append-only: barisnya TIDAK dihapus, cukup pelanggan/transaksi/pengguna.
  sqlite.prepare("DELETE FROM transaksi WHERE id_transaksi LIKE 'TRX-TEST-%'").run();
  sqlite.prepare("DELETE FROM pelanggan WHERE id_pelanggan LIKE 'PLG-TEST-%'").run();
  sqlite.prepare("DELETE FROM pengguna WHERE id_pengguna LIKE 'PGN-TEST-%'").run();

  const insP = sqlite.prepare(`
    INSERT OR IGNORE INTO pelanggan (id_pelanggan, nama, nomor_whatsapp, kode_majoo, dibuat_pada, diubah_pada)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const p of PELANGGAN) insP.run(p.id, p.nama, p.wa, p.majoo, NOW, NOW);
  console.log('  ✓ pelanggan:', PELANGGAN.length);

  const insT = sqlite.prepare(`
    INSERT OR IGNORE INTO transaksi (id_transaksi, no_nota, id_pelanggan, subtotal, diskon, ppn, biaya_layanan,
      potongan_poin, total, jumlah_bayar, kembalian, metode_bayar, items, sumber, external_ref,
      status_pencocokan, kode_pelanggan_majoo, dibuat_pada)
    VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, 0, 0, 'tunai', '[]', ?, ?, ?, ?, ?)
  `);
  for (const t of TRANSAKSI) {
    insT.run(t.id, `NOTA-${t.id}`, t.pelanggan, t.total, t.total, t.sumber, t.ref, t.status,
      MAJOO_PELANGGAN[t.pelanggan] ?? null, t.waktu);
  }
  console.log('  ✓ transaksi:', TRANSAKSI.length);

  // Ledger: satu batch masuk per pelanggan sebesar saldo poin-nya
  const insL = sqlite.prepare(`
    INSERT OR IGNORE INTO ledger_poin (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin, sisa_poin,
      kedaluwarsa_pada, keterangan, dibuat_pada)
    VALUES (?, ?, ?, 'masuk', ?, ?, ?, ?, ?)
  `);
  let n = 0;
  for (const p of PELANGGAN) {
    n++;
    const trx = TRANSAKSI.find(t => t.pelanggan === p.id);
    insL.run(`LDG-TEST-${String(n).padStart(3, '0')}`, p.id, trx ? trx.id : null,
      p.poin, p.poin, KEDALUWARSA, `Seed ${p.id}`, NOW);
  }
  console.log('  ✓ ledger_poin:', n);

  const insU = sqlite.prepare(`
    INSERT OR IGNORE INTO pengguna (id_pengguna, nama, email, kata_sandi_hash, peran, aktif, dibuat_pada, diubah_pada)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `);
  insU.run('PGN-TEST-001', 'Admin Test', 'admin@test.local', '$2b$10$dummy', 'admin', NOW, NOW);
  insU.run('PGN-TEST-002', 'Kasir Test', 'kasir@test.local', '$2b$10$dummy', 'kasir', NOW, NOW);
  console.log('  ✓ pengguna: 2');
}

// ====== SUPABASE (schema beda: id, whatsapp, poin, created_at, source) ======
async function seedSupabase() {
  console.log('🌱 Seeding Supabase...');

  await supabase.from('transaksi').delete().like('no_nota', 'NOTA-TRX-TEST-%');
  await supabase.from('pelanggan').delete().like('kode_majoo', 'MJ-%');

  const { error: errP } = await supabase.from('pelanggan').insert(
    PELANGGAN.map(p => ({
      id: UUID_PELANGGAN[p.id], nama: p.nama, whatsapp: p.wa, kode_majoo: p.majoo, poin: p.poin,
      created_at: NOW, updated_at: NOW,
    }))
  );
  if (errP) throw new Error(`pelanggan: ${errP.message}`);
  console.log('  ✓ pelanggan:', PELANGGAN.length);

  const { error: errT } = await supabase.from('transaksi').insert(
    TRANSAKSI.map(t => ({
      id: UUID_TRANSAKSI[t.id],
      pelanggan_id: UUID_PELANGGAN[t.pelanggan],
      no_nota: `NOTA-${t.id}`,
      subtotal: t.total,
      total: t.total,
      diskon: 0, ppn: 0, biaya_layanan: 0,
      jumlah_bayar: 0, kembalian: 0,
      poin_dipakai: 0, poin_didapat: 0,
      items: [],
      metode_bayar: 'tunai',
      source: t.sumber,
      external_ref: t.ref,
      status_pencocokan: t.status,
      kode_pelanggan_majoo: MAJOO_PELANGGAN[t.pelanggan] ?? null,
      created_at: t.waktu,
      dicatat_pada: t.waktu,
    }))
  );
  if (errT) throw new Error(`transaksi: ${errT.message}`);
  console.log('  ✓ transaksi:', TRANSAKSI.length);

  console.log('  ℹ saldo poin ada di pelanggan.poin (bukan tabel ledger)');
}

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  SEED PARALEL: SQLite + Supabase');
  console.log('═══════════════════════════════════════\n');
  try {
    seedSQLite();
    await seedSupabase();
    console.log('\n✅ Seed selesai - data setara di kedua backend');
  } catch (e) {
    console.error('\n❌ Seed gagal:', e.message);
    process.exit(1);
  }
}

main();
