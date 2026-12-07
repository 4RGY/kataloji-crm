#!/usr/bin/env node
// Seed data deterministik untuk uji paralel SQLite vs Supabase
// Jalankan: node scripts/seed-parallel-test.mjs

import { createClient } from '@supabase/supabase-js';
import Database from 'better-sqlite3';
import { readFileSync } from 'fs';
import { randomUUID } from 'crypto';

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

// ====== KONFIGURASI ======
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SQLITE_PATH = 'd1/kataloji.db';

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('❌ Env Supabase tidak lengkap');
  process.exit(1);
}

// ====== CLIENTS ======
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const sqlite = new Database(SQLITE_PATH);

// ====== DATA UJI DETERMINISTIK ======
// Gunakan ID tetap supaya hasil query sama di kedua backend
const TEST_DATA = {
  pelanggan: [
    { id_pelanggan: 'PLG-TEST-001', nama: 'Budi Santoso', nomor_whatsapp: '6281234567890', kode_majoo: 'MJ-001', poin: 150 },
    { id_pelanggan: 'PLG-TEST-002', nama: 'Siti Rahayu', nomor_whatsapp: '6281234567891', kode_majoo: 'MJ-002', poin: 75 },
    { id_pelanggan: 'PLG-TEST-003', nama: 'Ahmad Fauzi', nomor_whatsapp: '6281234567892', kode_majoo: 'MJ-003', poin: 200 },
  ],
  transaksi: [
    { id_transaksi: 'TRX-TEST-001', id_pelanggan: 'PLG-TEST-001', total: 50000, status_pencocokan: 'terhubung', sumber: 'crm_pos', external_ref: 'EXT-001', dibuat_pada: '2025-01-15T10:00:00.000Z' },
    { id_transaksi: 'TRX-TEST-002', id_pelanggan: 'PLG-TEST-001', total: 75000, status_pencocokan: 'belum', sumber: 'majoo', external_ref: 'EXT-002', dibuat_pada: '2025-01-16T11:00:00.000Z' },
    { id_transaksi: 'TRX-TEST-003', id_pelanggan: 'PLG-TEST-002', total: 30000, status_pencocokan: 'terhubung', sumber: 'crm_pos', external_ref: 'EXT-003', dibuat_pada: '2025-01-17T12:00:00.000Z' },
    { id_transaksi: 'TRX-TEST-004', id_pelanggan: 'PLG-TEST-003', total: 100000, status_pencocokan: 'terhubung', sumber: 'crm_pos', external_ref: 'EXT-004', dibuat_pada: '2025-01-18T13:00:00.000Z' },
  ],
  ledger_poin: [
    { id_ledger: 'LDG-TEST-001', id_pelanggan: 'PLG-TEST-001', id_transaksi: 'TRX-TEST-001', jenis: 'masuk', jumlah_poin: 50, sisa_poin: 50, kedaluwarsa_pada: '2026-01-15' },
    { id_ledger: 'LDG-TEST-002', id_pelanggan: 'PLG-TEST-001', id_transaksi: 'TRX-TEST-002', jenis: 'masuk', jumlah_poin: 100, sisa_poin: 100, kedaluwarsa_pada: '2026-01-16' },
    { id_ledger: 'LDG-TEST-003', id_pelanggan: 'PLG-TEST-002', id_transaksi: 'TRX-TEST-003', jenis: 'masuk', jumlah_poin: 75, sisa_poin: 75, kedaluwarsa_pada: '2026-01-17' },
    { id_ledger: 'LDG-TEST-004', id_pelanggan: 'PLG-TEST-003', id_transaksi: 'TRX-TEST-004', jenis: 'masuk', jumlah_poin: 200, sisa_poin: 200, kedaluwarsa_pada: '2026-01-18' },
  ],
  pengguna: [
    { id_pengguna: 'PGN-TEST-001', nama: 'Admin Test', email: 'admin@test.local', peran: 'admin', aktif: 1, kata_sandi_hash: '$2b$10$dummyhash' },
    { id_pengguna: 'PGN-TEST-002', nama: 'Kasir Test', email: 'kasir@test.local', peran: 'kasir', aktif: 1, kata_sandi_hash: '$2b$10$dummyhash' },
  ]
};

// ====== HELPER ======
function nowISO() {
  return new Date().toISOString();
}

async function seedSupabase() {
  console.log('🌱 Seeding Supabase...');
  
  // Hapus data test lama (berdasarkan ID prefix)
  await supabase.from('ledger_poin').delete().like('id_ledger', 'LDG-TEST-%');
  await supabase.from('transaksi').delete().like('id_transaksi', 'TRX-TEST-%');
  await supabase.from('pelanggan').delete().like('id_pelanggan', 'PLG-TEST-%');
  await supabase.from('pengguna').delete().like('id_pengguna', 'PGN-TEST-%');

  // Insert pelanggan
  const { error: errPelanggan } = await supabase
    .from('pelanggan')
    .insert(TEST_DATA.pelanggan.map(p => ({
      ...p,
      diarsipkan_pada: null,
      diarsipkan_oleh: null,
      alasan_arsip: null,
      dibuat_pada: nowISO(),
      diubah_pada: nowISO()
    })));
  if (errPelanggan) throw errPelanggan;
  console.log('  ✓ pelanggan:', TEST_DATA.pelanggan.length);

  // Insert transaksi
  const { error: errTransaksi } = await supabase
    .from('transaksi')
    .insert(TEST_DATA.transaksi.map(t => ({
      ...t,
      no_nota: `NOTA-${t.id_transaksi}`,
      subtotal: t.total,
      diskon: 0, ppn: 0, biaya_layanan: 0, potongan_poin: 0,
      jumlah_bayar: t.total, kembalian: 0,
      metode_bayar: 'tunai', items: '[]',
      id_promo: null,
      nama_pelanggan_majoo: null,
      kode_pelanggan_majoo: null,
      tanggal_majoo: null,
      id_pencatat: null, nama_pencatat: null,
      dicatat_pada: t.dibuat_pada
    })));
  if (errTransaksi) throw errTransaksi;
  console.log('  ✓ transaksi:', TEST_DATA.transaksi.length);

  // Insert ledger_poin
  const { error: errLedger } = await supabase
    .from('ledger_poin')
    .insert(TEST_DATA.ledger_poin.map(l => ({
      ...l,
      keterangan: `Test seed ${l.id_ledger}`,
      dibuat_pada: nowISO()
    })));
  if (errLedger) throw errLedger;
  console.log('  ✓ ledger_poin:', TEST_DATA.ledger_poin.length);

  // Insert pengguna
  const { error: errPengguna } = await supabase
    .from('pengguna')
    .insert(TEST_DATA.pengguna.map(p => ({
      ...p,
      dibuat_pada: nowISO(),
      diubah_pada: nowISO()
    })));
  if (errPengguna) throw errPengguna;
  console.log('  ✓ pengguna:', TEST_DATA.pengguna.length);
}

function seedSQLite() {
  console.log('🌱 Seeding SQLite...');
  
  // Hapus data test lama
  sqlite.prepare("DELETE FROM ledger_poin WHERE id_ledger LIKE 'LDG-TEST-%'").run();
  sqlite.prepare("DELETE FROM transaksi WHERE id_transaksi LIKE 'TRX-TEST-%'").run();
  sqlite.prepare("DELETE FROM pelanggan WHERE id_pelanggan LIKE 'PLG-TEST-%'").run();
  sqlite.prepare("DELETE FROM pengguna WHERE id_pengguna LIKE 'PGN-TEST-%'").run();

  const insPelanggan = sqlite.prepare(`
    INSERT INTO pelanggan (id_pelanggan, nama, nomor_whatsapp, kode_majoo, diarsipkan_pada, diarsipkan_oleh, alasan_arsip, dibuat_pada, diubah_pada)
    VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)
  `);
  const now = nowISO();
  for (const p of TEST_DATA.pelanggan) {
    insPelanggan.run(p.id_pelanggan, p.nama, p.nomor_whatsapp, p.kode_majoo, now, now);
  }
  console.log('  ✓ pelanggan:', TEST_DATA.pelanggan.length);

  const insTransaksi = sqlite.prepare(`
    INSERT INTO transaksi (id_transaksi, no_nota, id_pelanggan, subtotal, diskon, ppn, biaya_layanan, potongan_poin, total, jumlah_bayar, kembalian, metode_bayar, items, id_promo, sumber, external_ref, status_pencocokan, nama_pelanggan_majoo, kode_pelanggan_majoo, tanggal_majoo, id_pencatat, nama_pencatat, dicatat_pada, dibuat_pada)
    VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, ?, 0, 'tunai', '[]', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)
  `);
  for (const t of TEST_DATA.transaksi) {
    insTransaksi.run(t.id_transaksi, `NOTA-${t.id_transaksi}`, t.id_pelanggan, t.total, t.total, t.total, t.sumber, t.external_ref, t.status_pencocokan, t.dibuat_pada, now);
  }
  console.log('  ✓ transaksi:', TEST_DATA.transaksi.length);

  const insLedger = sqlite.prepare(`
    INSERT INTO ledger_poin (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin, sisa_poin, kedaluwarsa_pada, keterangan, dibuat_pada)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const l of TEST_DATA.ledger_poin) {
    insLedger.run(l.id_ledger, l.id_pelanggan, l.id_transaksi, l.jenis, l.jumlah_poin, l.sisa_poin, l.kedaluwarsa_pada, `Test seed ${l.id_ledger}`, now);
  }
  console.log('  ✓ ledger_poin:', TEST_DATA.ledger_poin.length);

  const insPengguna = sqlite.prepare(`
    INSERT INTO pengguna (id_pengguna, nama, email, kata_sandi_hash, peran, aktif, dibuat_pada, diubah_pada)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of TEST_DATA.pengguna) {
    insPengguna.run(p.id_pengguna, p.nama, p.email, p.kata_sandi_hash, p.peran, p.aktif, now, now);
  }
  console.log('  ✓ pengguna:', TEST_DATA.pengguna.length);
}

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  SEED PARALEL: SQLite + Supabase');
  console.log('═══════════════════════════════════════\n');
  
  try {
    seedSQLite();
    await seedSupabase();
    console.log('\n✅ Seed selesai - data identik di kedua backend');
  } catch (e) {
    console.error('\n❌ Seed gagal:', e.message);
    process.exit(1);
  }
}

main();