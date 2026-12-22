"""Migrasi longgarkan CHECK status_pencocokan di tabel transaksi (SQLite).

Kenapa perlu rebuild tabel: SQLite tidak bisa mengubah CHECK lewat ALTER TABLE,
jadi prosedur resmi 12 langkah dipakai (buat tabel baru, salin, tukar nama,
buat ulang index & view). Data tidak diubah nilainya.

Aman:
  - cadangan otomatis dibuat lebih dulu
  - berjalan dalam satu transaksi; gagal = rollback penuh
  - idempoten: kalau CHECK sudah longgar, langsung berhenti
  - foreign_key_check dijalankan di akhir

Pakai:
    python d1/migrasi_status_pencocokan.py
    python d1/migrasi_status_pencocokan.py --db jalur/lain.db
"""
from __future__ import annotations

import argparse
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parent
SKEMA = BASE / "schema.sql"

# DDL transaksi baru diambil langsung dari schema.sql (sumber kebenaran),
# supaya migrasi tidak pernah menyimpang dari skema yang dipakai init_db.py.
NILAI_DIIZINKAN = ("terhubung", "menunggu_pencocokan", "anonim", "belum", "diabaikan")

INDEX = [
    "CREATE INDEX IF NOT EXISTS idx_transaksi_pelanggan  ON transaksi (id_pelanggan);",
    "CREATE INDEX IF NOT EXISTS idx_transaksi_dibuat     ON transaksi (dibuat_pada DESC);",
    "CREATE INDEX IF NOT EXISTS idx_transaksi_pencatat   ON transaksi (id_pencatat, dicatat_pada DESC);",
    "CREATE INDEX IF NOT EXISTS idx_transaksi_status     ON transaksi (status_pencocokan);",
    """CREATE INDEX IF NOT EXISTS idx_transaksi_pelanggan_waktu
         ON transaksi (id_pelanggan, dibuat_pada DESC);""",
]

VIEW = """CREATE VIEW rekap_pencatat_transaksi AS
SELECT
  t.id_pencatat                                          AS id_staf,
  COALESCE(t.nama_pencatat, 'Tanpa jejak')               AS nama,
  COUNT(*)                                               AS jumlah_transaksi,
  COALESCE(SUM(t.total), 0)                              AS total_omzet,
  MAX(t.dicatat_pada)                                    AS terakhir_mencatat
FROM transaksi t
GROUP BY t.id_pencatat, COALESCE(t.nama_pencatat, 'Tanpa jejak');"""


def ddl_transaksi() -> str:
    """Ambil blok CREATE TABLE transaksi dari schema.sql."""
    teks = SKEMA.read_text(encoding="utf-8")
    mulai = teks.index("CREATE TABLE IF NOT EXISTS transaksi (")
    akhir = teks.index("\n);", mulai) + len("\n);")
    return teks[mulai:akhir].replace(
        "CREATE TABLE IF NOT EXISTS transaksi (", "CREATE TABLE transaksi_baru (", 1
    )


def sudah_longgar(con: sqlite3.Connection) -> bool:
    sql = con.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='transaksi'"
    ).fetchone()
    if not sql:
        raise SystemExit("Tabel transaksi tidak ditemukan. Salah --db?")
    return all(f"'{n}'" in sql[0] for n in NILAI_DIIZINKAN)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--db", default=str(BASE / "kataloji.db"))
    args = p.parse_args()
    db = Path(args.db).resolve()

    if not db.exists():
        raise SystemExit(f"Database tidak ditemukan: {db}")

    con = sqlite3.connect(db)
    con.isolation_level = None
    try:
        if sudah_longgar(con):
            print("CHECK sudah longgar. Tidak ada yang dikerjakan.")
            return

        cadangan = db.with_name(f"{db.stem}.backup-{datetime.now():%Y%m%d-%H%M}.db")
        con.close()
        shutil.copy2(db, cadangan)
        print(f"Cadangan dibuat: {cadangan.name}")

        con = sqlite3.connect(db)
        con.isolation_level = None
        jumlah = con.execute("SELECT COUNT(*) FROM transaksi").fetchone()[0]
        print(f"Baris transaksi sebelum migrasi: {jumlah}")

        kolom = [r[1] for r in con.execute("PRAGMA table_info(transaksi)")]
        daftar = ", ".join(kolom)
        baru = ddl_transaksi()

        con.execute("PRAGMA foreign_keys = OFF")
        con.execute("BEGIN")
        con.execute("DROP VIEW IF EXISTS rekap_pencatat_transaksi")
        con.execute(baru)
        con.execute(f"INSERT INTO transaksi_baru ({daftar}) SELECT {daftar} FROM transaksi")
        con.execute("DROP TABLE transaksi")
        con.execute("ALTER TABLE transaksi_baru RENAME TO transaksi")
        for sql in INDEX:
            con.execute(sql)
        con.execute(VIEW)
        con.execute("COMMIT")
        con.execute("PRAGMA foreign_keys = ON")

        sesudah = con.execute("SELECT COUNT(*) FROM transaksi").fetchone()[0]
        rusak = con.execute("PRAGMA foreign_key_check").fetchall()
        integritas = con.execute("PRAGMA integrity_check").fetchone()[0]
        print(f"Baris transaksi sesudah migrasi: {sesudah}")
        print(f"integrity_check: {integritas}; foreign_key_check: {len(rusak)} masalah")
        if sesudah != jumlah or rusak or integritas != "ok":
            raise SystemExit("Migrasi TIDAK bersih. Pulihkan dari cadangan di atas.")
        print("Migrasi selesai.")
    finally:
        con.close()


if __name__ == "__main__":
    main()
