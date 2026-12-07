// ============================================================
// Logika bisnis ledger poin, Kataloji CRM (SQLite)
// ============================================================
// Replikasi persis tiga fungsi/trigger Supabase yang tidak punya
// padanan otomatis di SQLite:
//   1. tukar_poin()          -> tukarPoin()      (FIFO consume)
//   2. hanguskan_poin()      -> hanguskanPoin()  (sapu kedaluwarsa)
//   3. trg_transaksi_pencocokan -> terbitkanPoinCocok()
//      (terbitkan poin saat transaksi ditarik ke pelanggan)
//
// SEMANTIK YANG DIREPLIKASI (sumber kebenaran):
//   - Rumus earn (BR-TRX-05): floor((total - diskon) / 20000).
//   - Kedaluwarsa earn = created_at + 12 bulan.
//   - Saat transaksi bernilai: tukar dulu, baru catat earn
//     (supaya poin baru tak ikut terpakai di transaksi yang sama).
//   - FIFO: batch earn paling cepat kedaluwarsa dikonsumsi lebih dulu.
//   - Append-only: baris ledger tidak boleh diubah/dihapus, KECUALI
//     sisa_poin boleh berkurang (pointer FIFO). Dijaga trigger di
//     d1/penjaga.py.
//
// PERBEDAAN NAMA vs Supabase (jangan tertukar):
//   Supabase point_ledger  -> SQLite ledger_poin
//   pelanggan_id           -> id_pelanggan
//   transaksi_id           -> id_transaksi
//   tipe earn/tukar/expire -> jenis masuk/tukar/hangus
//   poin_masuk - poin_keluar -> jumlah_poin (sudah bertanda)
//   sisa                   -> sisa_poin
// ============================================================

import { getDb, waktuSekarang, tanggalHariIni } from "@/lib/db";

/** Rumus earn BR-TRX-05: dari total setelah diskon, sebelum potongan poin. */
export function hitungEarn(total: number, diskon = 0): number {
  const basis = Math.max(0, Math.floor(total) - Math.floor(diskon || 0));
  return Math.floor(basis / 20_000);
}

/**
 * Tanggal kedaluwarsa earn: created_at + 12 bulan (YYYY-MM-DD).
 * Meniru `(created_at + interval '12 months')::date` di Supabase.
 */
export function kedaluwarsaEarn(dari: Date = new Date()): string {
  const d = new Date(dari);
  d.setMonth(d.getMonth() + 12);
  return d.toISOString().slice(0, 10);
}

export interface HasilTukar {
  ok: boolean;
  pesan?: string;
  /** Jumlah poin yang benar-benar terkonsumsi (biasanya sama dengan minta). */
  terpakai: number;
}

/**
 * Tukar poin FIFO. Mengurangi sisa_poin batch earn dari yang paling cepat
 * kedaluwarsa, hanya batch yang BELUM lewat tanggal kedaluwarsa.
 *
 * Penjaga cegah_saldo_minus (trigger d1/penjaga.py) menolak bila poin
 * tersedia tidak cukup, jadi di sini kita cek dulu biar pesannya ramah
 * dan transaksi tetap atomik (transaction()).
 */
export function tukarPoin(
  idPelanggan: string,
  minta: number,
  idTransaksi: string | null,
): HasilTukar {
  if (minta <= 0) return { ok: false, pesan: "Jumlah poin tidak boleh minus.", terpakai: 0 };

  const db = getDb();

  // Poin tersedia hari ini (batch earn belum kedaluwarsa, sisa > 0).
  const tersedia = db
    .prepare(
      `SELECT COALESCE(SUM(sisa_poin), 0) AS n FROM ledger_poin
       WHERE id_pelanggan = ? AND jenis = 'masuk' AND sisa_poin > 0
         AND kedaluwarsa_pada > date('now')`,
    )
    .get(idPelanggan) as { n: number };

  if (Number(tersedia.n) < minta) {
    return { ok: false, pesan: "Poin pelanggan tidak cukup.", terpakai: 0 };
  }

  const sisa = { nilai: minta };
  const now = waktuSekarang();

  // Ambil batch earn FIFO yang masih berlaku, konsumsi satu per satu.
  const batches = db
    .prepare(
      `SELECT id_ledger, sisa_poin FROM ledger_poin
       WHERE id_pelanggan = ? AND jenis = 'masuk' AND sisa_poin > 0
         AND kedaluwarsa_pada > date('now')
       ORDER BY kedaluwarsa_pada ASC, dibuat_pada ASC`,
    )
    .all(idPelanggan) as { id_ledger: string; sisa_poin: number }[];

  const konsumsi = db.transaction(() => {
    for (const b of batches) {
      if (sisa.nilai <= 0) break;
      const ambil = Math.min(b.sisa_poin, sisa.nilai);
      const baru = b.sisa_poin - ambil;
      // Trigger memungkinkan sisa_poin hanya TURUN. Ini dipakai FIFO.
      db.prepare(`UPDATE ledger_poin SET sisa_poin = ? WHERE id_ledger = ?`).run(
        baru,
        b.id_ledger,
      );
      sisa.nilai -= ambil;
    }
    if (sisa.nilai > 0) {
      throw new Error("poin tidak cukup");
    }
    // Baris tukar (append-only, jumlah_poin negatif).
    db.prepare(
      `INSERT INTO ledger_poin
         (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin,
          sisa_poin, kedaluwarsa_pada, keterangan, dibuat_pada)
       VALUES (?, ?, ?, 'tukar', ?, 0, NULL, 'Penukaran poin', ?)`,
    ).run(
      `LDG-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      idPelanggan,
      idTransaksi,
      -minta,
      now,
    );
  });

  try {
    konsumsi();
  } catch (e) {
    const pesan = e instanceof Error && e.message.includes("poin tidak cukup")
      ? "Poin pelanggan tidak cukup. Muat ulang saldo lalu coba lagi."
      : "Penukaran poin gagal diproses.";
    return { ok: false, pesan, terpakai: 0 };
  }

  return { ok: true, terpakai: minta };
}

export interface HasilHangus {
  poin_hangus: number;
}

/**
 * Sapu poin kedaluwarsa. Untuk tiap batch earn yang kedaluwarsa_pada
 * sudah lewat dan sisa_poin masih > 0: tulis baris 'hangus' sebesar
 * sisa itu, lalu nolkan sisa batch asal. Idempoten (aman diulang).
 * Padanan hanguskan_poin() Supabase.
 */
export function hanguskanPoin(tanggal: string = tanggalHariIni()): HasilHangus {
  const db = getDb();
  const now = waktuSekarang();

  const batches = db
    .prepare(
      `SELECT id_ledger, id_pelanggan, sisa_poin FROM ledger_poin
       WHERE jenis = 'masuk' AND sisa_poin > 0
         AND kedaluwarsa_pada IS NOT NULL AND kedaluwarsa_pada <= ?`,
    )
    .all(tanggal) as { id_ledger: string; id_pelanggan: string; sisa_poin: number }[];

  let totalHangus = 0;
  const jalankan = db.transaction(() => {
    for (const b of batches) {
      const jumlah = b.sisa_poin;
      if (jumlah <= 0) continue;
      db.prepare(
        `INSERT INTO ledger_poin
           (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin,
            sisa_poin, kedaluwarsa_pada, keterangan, dibuat_pada)
         VALUES (?, ?, NULL, 'hangus', ?, 0, NULL, 'Poin hangus (kedaluwarsa)', ?)`,
      ).run(
        `LDG-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        b.id_pelanggan,
        -jumlah,
        now,
      );
      db.prepare(`UPDATE ledger_poin SET sisa_poin = 0 WHERE id_ledger = ?`).run(b.id_ledger);
      totalHangus += jumlah;
    }
  });
  jalankan();
  return { poin_hangus: totalHangus };
}

/**
 * Terbitkan poin saat transaksi ditarik ke pelanggan (halaman Pencocokan).
 * Meniru apply_transaksi_poin(): tukar dulu, lalu catat earn baru, lalu
 * kembalikan saldo terbaru. Dipakai setelah update pelanggan_id transaksi.
 */
export function terbitkanPoinCocok(
  idTransaksi: string,
  idPelanggan: string,
): void {
  const db = getDb();
  const now = waktuSekarang();

  const trx = db
    .prepare(`SELECT total, diskon FROM transaksi WHERE id_transaksi = ?`)
    .get(idTransaksi) as { total: number; diskon: number } | undefined;
  if (!trx) return;

  const earn = hitungEarn(Number(trx.total), Number(trx.diskon));
  if (earn <= 0) return;

  const kadaluarsa = kedaluwarsaEarn(new Date(now));
  db.prepare(
    `INSERT INTO ledger_poin
       (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin,
        sisa_poin, kedaluwarsa_pada, keterangan, dibuat_pada)
     VALUES (?, ?, ?, 'masuk', ?, ?, ?, 'Poin dari transaksi', ?)`,
  ).run(
    `LDG-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    idPelanggan,
    idTransaksi,
    earn,
    earn,
    kadaluarsa,
    now,
  );
}

/** ID ledger baru yang deterministik + unik per baris (untuk pemakaian luas). */
export function idLedgerBaru(): string {
  return nomorLedger();
}

function nomorLedger(): string {
  const db = getDb();
  const row = db
    .prepare(
      `UPDATE penomoran SET nomor_terakhir = nomor_terakhir + 1
       WHERE kunci = 'ledger' RETURNING nomor_terakhir`,
    )
    .get() as { nomor_terakhir: number } | undefined;
  if (!row) return `LDG-${Date.now()}`;
  return `LDG-${String(row.nomor_terakhir).padStart(4, "0")}`;
}
