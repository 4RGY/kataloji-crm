"""
Buat database D1/SQLite baru dari d1/schema.sql.
Aman: menolak menimpa file database yang sudah ada.
"""

import sqlite3
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
SCHEMA = BASE / "schema.sql"
DB_DEFAULT = BASE / "kataloji.db"


def main():
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else DB_DEFAULT

    if target.exists():
        print(f"DITOLAK: {target} sudah ada.")
        print("Skrip ini tidak menimpa database. Hapus manual kalau memang mau ulang.")
        sys.exit(1)

    sql = SCHEMA.read_text(encoding="utf-8")
    con = sqlite3.connect(target)
    con.execute("PRAGMA foreign_keys = ON")
    con.executescript(sql)

    # Penjaga dipasang dari satu sumber definisi (d1/penjaga.py), bukan dari
    # schema.sql, supaya tidak ada parsing titik koma yang rapuh.
    import penjaga

    penjaga.pasang(con)
    con.commit()

    tabel = con.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    ).fetchone()[0]
    terpasang = con.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger'"
    ).fetchone()[0]
    view = con.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='view'").fetchone()[0]
    fk = con.execute("PRAGMA foreign_keys").fetchone()[0]

    con.close()
    print(f"DIBUAT  : {target}")
    print(f"tabel   : {tabel}")
    print(f"view    : {view}")
    print(f"FK aktif: {'ya' if fk else 'TIDAK'}")


if __name__ == "__main__":
    main()
