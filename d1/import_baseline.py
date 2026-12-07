"""
Import baseline Supabase -> database D1 (SQLite).

Dijalankan SEKALI saat migrasi. Bukan bagian runtime aplikasi.

Sifat:
  - Idempoten: aman dijalankan ulang. Pakai INSERT OR REPLACE berdasarkan
    kunci alami, bukan INSERT polos yang akan gagal di run kedua.
  - Atomik: seluruh import dalam satu transaksi. Gagal di tengah = rollback,
    database tidak pernah setengah terisi.
  - Read-only terhadap Supabase: hanya membaca file JSON hasil export.

PEMETAAN ID
  UUID lama -> ID berurutan baru, dicatat di id_map.json supaya bisa
  dilacak balik. Format: PGN-001, PLG-0001, TRX-0001, LDG-0001, KMP-0001.

PEMETAAN KOLOM PENTING
  point_ledger (10 kolom) -> ledger_poin (8 kolom)
    poin_masuk / poin_keluar  -> jumlah_poin bertanda (+masuk / -keluar)
    tipe 'earn'               -> jenis 'masuk'
    tipe 'redeem'             -> jenis 'tukar'
  transaksi.poin_didapat      -> DIBUANG, diturunkan dari ledger (selisih 0)
  transaksi.poin_dipakai      -> DIBUANG, diturunkan dari ledger
  transaksi.dicatat_oleh      -> id_pencatat
  transaksi.dicatat_oleh_nama -> nama_pencatat (snapshot audit)
  pelanggan.poin              -> DIBUANG, saldo dari view saldo_pelanggan

Cara pakai:
  python d1/import_baseline.py --dry-run
  python d1/import_baseline.py --db d1/kataloji.db
"""

import argparse
import json
import sqlite3
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
EXPORT_DIR = BASE / "scripts" / "supabase_export"

# Nilai yang tidak ada di data tapi dibutuhkan CHECK constraint.
JENIS_MAP = {"earn": "masuk", "redeem": "tukar", "hangus": "hangus", "expire": "hangus"}


def load_baseline():
    files = sorted(EXPORT_DIR.glob("baseline_*.json"))
    if not files:
        print(f"TIDAK ADA baseline di {EXPORT_DIR}")
        sys.exit(2)
    path = files[-1]
    print(f"baseline : {path.name}")
    return path, json.loads(path.read_text(encoding="utf-8"))


def rows(data, table):
    return data["tables"].get(table, {}).get("rows") or []


def seq(prefix, n, width=3):
    return f"{prefix}-{n:0{width}d}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=str(BASE / "d1" / "kataloji.db"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    _, data = load_baseline()

    db_path = Path(args.db)
    if not db_path.exists() and not args.dry_run:
        print(f"DB belum ada: {db_path}")
        print("Buat dulu:  python d1/init_db.py")
        sys.exit(2)

    con = sqlite3.connect(db_path)
    con.execute("PRAGMA foreign_keys = ON")

    id_map = {
        "pengguna": {},
        "pelanggan": {},
        "transaksi": {},
        "ledger": {},
        "kampanye": {},
    }
    laporan = {}

    def id_pengguna(uuid_lama):
        if not uuid_lama:
            return None
        return id_map["pengguna"].get(uuid_lama)

    try:
        con.execute("BEGIN")

        # Penjaga saldo + append-only dilepas SELAMA import.
        # Alasan teknis: trigger BEFORE INSERT dievaluasi sebelum
        # ON CONFLICT sempat bekerja, sehingga re-run import ditolak padahal
        # barisnya cuma duplikat yang seharusnya di-skip. Import jalan dengan
        # kredensial admin dan menimpa seluruh data, jadi selama import
        # penjaga ini dimatikan. Setelah import, penjaga dipasang ulang dan
        # aktif selama hidup database untuk operasi aplikasi.
        import penjaga

        penjaga.lepas(con)

        # ---------- pengguna ----------
        n = 0
        for r in rows(data, "profile"):
            n += 1
            baru = seq("PGN", n)
            id_map["pengguna"][r["id"]] = baru
            con.execute(
                """INSERT INTO pengguna
                   (id_pengguna, nama, email, kata_sandi_hash, peran, aktif, dibuat_pada, diubah_pada)
                   VALUES (?,?,?,?,?,?,?,?)
                   ON CONFLICT(id_pengguna) DO UPDATE SET
                     nama = excluded.nama, email = excluded.email,
                     kata_sandi_hash = excluded.kata_sandi_hash, peran = excluded.peran,
                     aktif = excluded.aktif, dibuat_pada = excluded.dibuat_pada,
                     diubah_pada = excluded.diubah_pada""",
                (
                    baru,
                    r["nama"],
                    None,                     # profile lama tidak menyimpan email
                    None,                     # belum ada kata sandi -> belum bisa login
                    r["role"],
                    1,
                    r["created_at"],
                    r["updated_at"],
                ),
            )
        laporan["pengguna"] = n

        # ---------- pelanggan ----------
        n = 0
        for r in rows(data, "pelanggan"):
            n += 1
            baru = seq("PLG", n, 4)
            id_map["pelanggan"][r["id"]] = baru
            con.execute(
                """INSERT INTO pelanggan
                   (id_pelanggan, nama, nomor_whatsapp, tanggal_lahir, jenis_kelamin,
                    email, alamat, catatan, kode_majoo, diarsipkan_pada,
                    diarsipkan_oleh, alasan_arsip, dibuat_pada, diubah_pada)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id_pelanggan) DO UPDATE SET
                     nama = excluded.nama, nomor_whatsapp = excluded.nomor_whatsapp,
                     tanggal_lahir = excluded.tanggal_lahir,
                     jenis_kelamin = excluded.jenis_kelamin, email = excluded.email,
                     alamat = excluded.alamat, catatan = excluded.catatan,
                     kode_majoo = excluded.kode_majoo,
                     diarsipkan_pada = excluded.diarsipkan_pada,
                     diarsipkan_oleh = excluded.diarsipkan_oleh,
                     alasan_arsip = excluded.alasan_arsip,
                     dibuat_pada = excluded.dibuat_pada,
                     diubah_pada = excluded.diubah_pada""",
                (
                    baru,
                    r["nama"],
                    r["whatsapp"],
                    r.get("tgl_lahir"),
                    r.get("jenis_kelamin"),
                    r.get("email"),
                    r.get("alamat"),
                    r.get("catatan"),
                    r.get("kode_majoo"),
                    r.get("diarsipkan_pada"),
                    id_pengguna(r.get("diarsipkan_oleh")),
                    r.get("alasan_arsip"),
                    r["created_at"],
                    r["updated_at"],
                ),
            )
        laporan["pelanggan"] = n

        # ---------- promo (0 baris, tapi jalankan supaya map lengkap) ----------
        n = 0
        for r in rows(data, "promo"):
            n += 1
            id_map.setdefault("promo", {})[r["id"]] = seq("PRM", n, 4)
            con.execute(
                """INSERT INTO promo
                   (id_promo, nama, tipe, nilai, syarat_min, aktif,
                    berlaku_mulai, berlaku_sampai, dibuat_pada)
                   VALUES (?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id_promo) DO UPDATE SET
                     nama = excluded.nama, tipe = excluded.tipe, nilai = excluded.nilai,
                     syarat_min = excluded.syarat_min, aktif = excluded.aktif,
                     berlaku_mulai = excluded.berlaku_mulai,
                     berlaku_sampai = excluded.berlaku_sampai,
                     dibuat_pada = excluded.dibuat_pada""",
                (
                    seq("PRM", n, 4), r["nama"], r["tipe"], r["nilai"],
                    r.get("syarat_min") or 0, 1 if r.get("aktif", True) else 0,
                    r.get("berlaku_mulai"), r.get("berlaku_sampai"),
                    r.get("created_at"),
                ),
            )
        laporan["promo"] = n

        # ---------- transaksi ----------
        n = 0
        for r in rows(data, "transaksi"):
            n += 1
            baru = seq("TRX", n, 4)
            id_map["transaksi"][r["id"]] = baru
            con.execute(
                """INSERT INTO transaksi
                   (id_transaksi, no_nota, id_pelanggan, subtotal, diskon, ppn,
                    biaya_layanan, potongan_poin, total, jumlah_bayar, kembalian,
                    metode_bayar, items, id_promo, sumber, external_ref,
                    status_pencocokan, nama_pelanggan_majoo, kode_pelanggan_majoo,
                    tanggal_majoo, id_pencatat, nama_pencatat, dicatat_pada,
                    dibuat_pada)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id_transaksi) DO UPDATE SET
                     no_nota = excluded.no_nota, id_pelanggan = excluded.id_pelanggan,
                     subtotal = excluded.subtotal, diskon = excluded.diskon,
                     ppn = excluded.ppn, biaya_layanan = excluded.biaya_layanan,
                     potongan_poin = excluded.potongan_poin,
                     total = excluded.total, jumlah_bayar = excluded.jumlah_bayar,
                     kembalian = excluded.kembalian, metode_bayar = excluded.metode_bayar,
                     items = excluded.items, id_promo = excluded.id_promo,
                     sumber = excluded.sumber, external_ref = excluded.external_ref,
                     status_pencocokan = excluded.status_pencocokan,
                     nama_pelanggan_majoo = excluded.nama_pelanggan_majoo,
                     kode_pelanggan_majoo = excluded.kode_pelanggan_majoo,
                     tanggal_majoo = excluded.tanggal_majoo,
                     id_pencatat = excluded.id_pencatat,
                     nama_pencatat = excluded.nama_pencatat,
                     dicatat_pada = excluded.dicatat_pada,
                     dibuat_pada = excluded.dibuat_pada""",
                (
                    baru,
                    r.get("no_nota"),
                    id_map["pelanggan"].get(r.get("pelanggan_id")),
                    r.get("subtotal") or 0,
                    r.get("diskon") or 0,
                    r.get("ppn") or 0,
                    r.get("biaya_layanan") or 0,
                    r.get("potongan_poin") or 0,
                    r["total"],
                    r.get("jumlah_bayar") or 0,
                    r.get("kembalian") or 0,
                    r.get("metode_bayar") or "tunai",
                    json.dumps(r.get("items") or [], ensure_ascii=False),
                    id_map.get("promo", {}).get(r.get("promo_id")),
                    r.get("source") or "crm_pos",
                    r.get("external_ref"),
                    r.get("status_pencocokan") or "terhubung",
                    r.get("nama_pelanggan_majoo"),
                    r.get("kode_pelanggan_majoo"),
                    r.get("tanggal_majoo"),
                    id_pengguna(r.get("dicatat_oleh")),
                    r.get("dicatat_oleh_nama"),
                    r.get("dicatat_pada"),
                    r.get("created_at"),
                ),
            )
        laporan["transaksi"] = n

        # ---------- ledger_poin ----------
        # WAJIB diurutkan kronologis. Ledger adalah catatan waktu, dan trigger
        # cegah_saldo_minus memeriksa saldo berjalan. Kalau baris tukar masuk
        # sebelum baris earn yang mendahuluinya, saldo sempat minus dan import
        # ditolak walaupun data aslinya sehat. Diuji: urutan file export tidak
        # kronologis, urutan created_at sehat (nol pelanggan pernah minus).
        n = 0
        redeem_tanpa_nota = 0
        baris_ledger = sorted(
            rows(data, "point_ledger"), key=lambda r: (r.get("created_at") or "")
        )
        for r in baris_ledger:
            n += 1
            jenis = JENIS_MAP.get(r["tipe"], r["tipe"])
            masuk = r.get("poin_masuk") or 0
            keluar = r.get("poin_keluar") or 0

            # satu kolom bertanda: terbit positif, konsumsi negatif
            jumlah = masuk - keluar
            if jumlah == 0:
                print(f"  LEWATI ledger {r['id']}: jumlah_poin 0")
                continue

            # konsistensi tanda vs jenis
            if jenis == "masuk" and jumlah < 0:
                jenis = "tukar"
            elif jenis == "tukar" and jumlah > 0:
                jenis = "masuk"

            id_trx = id_map["transaksi"].get(r.get("transaksi_id"))
            if jenis == "tukar" and not id_trx:
                redeem_tanpa_nota += 1

            # ON CONFLICT DO NOTHING, bukan OR REPLACE.
            # Ledger bersifat append-only: menjalankan import dua kali tidak
            # boleh menulis ulang baris lama. OR REPLACE akan melakukan
            # DELETE+INSERT dan ditolak trigger ledger_tidak_boleh_dihapus.
            cur = con.execute(
                """INSERT INTO ledger_poin
                   (id_ledger, id_pelanggan, id_transaksi, jenis, jumlah_poin,
                    sisa_poin, kedaluwarsa_pada, keterangan, dibuat_pada)
                   VALUES (?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id_ledger) DO NOTHING""",
                (
                    seq("LDG", n, 4),
                    id_map["pelanggan"].get(r["pelanggan_id"]),
                    id_trx,
                    jenis,
                    jumlah,
                    r.get("sisa") or 0,
                    r.get("kedaluwarsa_pada"),
                    r.get("keterangan"),
                    r.get("created_at"),
                ),
            )
            if cur.rowcount == 0:
                laporan["ledger_dilewati"] = laporan.get("ledger_dilewati", 0) + 1
        laporan["ledger_poin"] = n
        laporan["redeem_tanpa_nota"] = redeem_tanpa_nota

        # ---------- kampanye_kirim ----------
        n = 0
        for r in rows(data, "campaign_kirim"):
            n += 1
            id_map["kampanye"][r["id"]] = seq("KMP", n, 4)
            con.execute(
                """INSERT INTO kampanye_kirim
                   (id_kampanye, id_pelanggan, segmen, pesan, id_pengirim,
                    nama_pengirim, dikirim_pada)
                   VALUES (?,?,?,?,?,?,?)
                   ON CONFLICT(id_kampanye) DO UPDATE SET
                     id_pelanggan = excluded.id_pelanggan, segmen = excluded.segmen,
                     pesan = excluded.pesan, id_pengirim = excluded.id_pengirim,
                     nama_pengirim = excluded.nama_pengirim,
                     dikirim_pada = excluded.dikirim_pada""",
                (
                    seq("KMP", n, 4),
                    id_map["pelanggan"].get(r["pelanggan_id"]),
                    r["segmen"],
                    r["pesan"],
                    id_pengguna(r.get("dikirim_oleh")),
                    None,
                    r.get("dikirim_pada"),
                ),
            )
        laporan["kampanye_kirim"] = n

        # ---------- pengaturan ----------
        n = 0
        for r in rows(data, "settings"):
            n += 1
            con.execute(
                """INSERT INTO pengaturan (kunci, nilai, keterangan, diubah_pada)
                   VALUES (?,?,?,?)
                   ON CONFLICT(kunci) DO UPDATE SET
                     nilai = excluded.nilai, keterangan = excluded.keterangan,
                     diubah_pada = excluded.diubah_pada""",
                (r["key"], str(r["value"]), r.get("keterangan"), r.get("updated_at")),
            )
        laporan["pengaturan"] = n

        # ---------- sinkronkan penomoran dgn jumlah baris ----------
        for kunci, tabel, kolom in [
            ("pengguna", "pengguna", "id_pengguna"),
            ("pelanggan", "pelanggan", "id_pelanggan"),
            ("transaksi", "transaksi", "id_transaksi"),
            ("ledger", "ledger_poin", "id_ledger"),
            ("promo", "promo", "id_promo"),
            ("kampanye", "kampanye_kirim", "id_kampanye"),
        ]:
            jumlah = con.execute(f"SELECT COUNT(*) FROM {tabel}").fetchone()[0]
            con.execute(
                "UPDATE penomoran SET nomor_terakhir=? WHERE kunci=?", (jumlah, kunci)
            )

        if args.dry_run:
            con.rollback()
            print("\nDRY-RUN: semua perubahan dibatalkan (rollback).")
            print("Ringkasan di atas = jumlah baris yang AKAN diimport, bukan yang sudah masuk.")
            con.close()
            return 0

        con.commit()
        print("\nCOMMIT: data tersimpan.")

        # Pasang ulang penjaga yang tadi dilepas, DI LUAR transaksi.
        # Definisi dibaca dari d1/penjaga.py (satu sumber, tanpa parsing SQL).
        penjaga.pasang(con, if_not_exists=False)
        print(f"penjaga dipasang ulang: {penjaga.terpasang(con)}")

    except Exception as e:
        con.rollback()
        print(f"\nGAGAL, rollback total: {type(e).__name__}: {e}")
        con.close()
        sys.exit(1)

    print("\n=== RINGKASAN IMPORT ===")
    for k, v in laporan.items():
        print(f"  {k:20s} {v}")

    (Path(__file__).resolve().parent / "id_map.json").write_text(
        json.dumps(id_map, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(f"\nid_map.json ditulis ({sum(len(v) for v in id_map.values())} pemetaan)")

    # ---------- verifikasi saldo ----------
    print("\n=== VERIFIKASI SALDO (view vs ledger) ===")
    for row in con.execute(
        "SELECT id_pelanggan, nama, saldo_poin, poin_aktif FROM saldo_pelanggan ORDER BY id_pelanggan"
    ):
        print(f"  {row[0]:10s} {row[1][:16]:16s} saldo={row[2]:3d} aktif={row[3]:3d}")

    con.close()


if __name__ == "__main__":
    main()
