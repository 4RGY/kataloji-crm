"""
Verifikasi database hasil migrasi terhadap baseline Supabase.

Bukan unit test framework. Skrip ini memeriksa hal yang penting secara
operasional: jumlah baris, saldo poin, keutuhan relasi, fungsi view, dan
apakah penjaga benar-benar menolak data salah.

Jalankan: python d1/verify.py
Exit 0 = semua lolos. Exit 1 = ada yang gagal.
"""

import json
import sqlite3
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
DB = BASE / "kataloji.db"
EXPORT = BASE.parent / "scripts" / "supabase_export"

lolos = 0
gagal = 0


def cek(nama, kondisi, detail=""):
    global lolos, gagal
    if kondisi:
        lolos += 1
        print(f"  OK    {nama}" + (f"  ({detail})" if detail else ""))
    else:
        gagal += 1
        print(f"  GAGAL {nama}" + (f"  ({detail})" if detail else ""))


def main():
    if not DB.exists():
        print(f"Database tidak ada: {DB}")
        return 1

    baseline = sorted(EXPORT.glob("baseline_*.json"))[-1]
    data = json.loads(baseline.read_text(encoding="utf-8"))["tables"]
    print(f"baseline: {baseline.name}\n")

    con = sqlite3.connect(DB)
    con.execute("PRAGMA foreign_keys = ON")

    # ---------- 1. jumlah baris ----------
    print("1. JUMLAH BARIS vs baseline")
    peta = {
        "pelanggan": ("pelanggan", 8),
        "transaksi": ("transaksi", 21),
        "ledger_poin": ("point_ledger", 17),
        "pengguna": ("profile", 3),
        "kampanye_kirim": ("campaign_kirim", 2),
        "pengaturan": ("settings", 14),
    }
    for tabel_db, (tabel_lama, _) in peta.items():
        n_db = con.execute(f"SELECT COUNT(*) FROM {tabel_db}").fetchone()[0]
        n_asal = len(data[tabel_lama]["rows"])
        cek(f"{tabel_db} = {n_asal} baris", n_db == n_asal, f"db={n_db}")

    # ---------- 2. saldo poin ----------
    print("\n2. SALDO POIN (SUM ledger == total di baseline)")
    total_ledger = con.execute("SELECT COALESCE(SUM(jumlah_poin),0) FROM ledger_poin").fetchone()[0]
    total_asal = sum(
        (r.get("poin_masuk") or 0) - (r.get("poin_keluar") or 0)
        for r in data["point_ledger"]["rows"]
    )
    cek("total saldo cocok", total_ledger == total_asal, f"db={total_ledger} asal={total_asal}")

    negatif = con.execute(
        "SELECT COUNT(*) FROM (SELECT id_pelanggan, SUM(jumlah_poin) s "
        "FROM ledger_poin GROUP BY id_pelanggan HAVING s < 0)"
    ).fetchone()[0]
    cek("tidak ada pelanggan bersaldo minus", negatif == 0, f"ditemukan={negatif}")

    # ---------- 3. keutuhan relasi ----------
    print("\n3. KEUTUHAN RELASI")
    cek("foreign_key_check bersih",
        con.execute("PRAGMA foreign_key_check").fetchall() == [])

    orphan_trx = con.execute(
        "SELECT COUNT(*) FROM transaksi t LEFT JOIN pelanggan p "
        "ON t.id_pelanggan = p.id_pelanggan "
        "WHERE t.id_pelanggan IS NOT NULL AND p.id_pelanggan IS NULL"
    ).fetchone()[0]
    cek("semua transaksi punya pelanggan valid", orphan_trx == 0, f"orphan={orphan_trx}")

    orphan_ledger = con.execute(
        "SELECT COUNT(*) FROM ledger_poin l LEFT JOIN pelanggan p "
        "ON l.id_pelanggan = p.id_pelanggan WHERE p.id_pelanggan IS NULL"
    ).fetchone()[0]
    cek("semua ledger punya pelanggan valid", orphan_ledger == 0, f"orphan={orphan_ledger}")

    # ---------- 4. penomoran ----------
    print("\n4. FORMAT ID BARU (bukan UUID)")
    pola = con.execute(
        "SELECT COUNT(*) FROM pelanggan WHERE id_pelanggan NOT GLOB 'PLG-[0-9][0-9][0-9][0-9]'"
    ).fetchone()[0]
    cek("semua id_pelanggan berformat PLG-NNNN", pola == 0, f"melanggar={pola}")

    pola = con.execute(
        "SELECT COUNT(*) FROM transaksi WHERE id_transaksi NOT GLOB 'TRX-[0-9][0-9][0-9][0-9]'"
    ).fetchone()[0]
    cek("semua id_transaksi berformat TRX-NNNN", pola == 0, f"melanggar={pola}")

    pola = con.execute(
        "SELECT COUNT(*) FROM ledger_poin WHERE id_ledger NOT GLOB 'LDG-[0-9][0-9][0-9][0-9]'"
    ).fetchone()[0]
    cek("semua id_ledger berformat LDG-NNNN", pola == 0, f"melanggar={pola}")

    # ---------- 5. view ----------
    print("\n5. VIEW")
    saldo = con.execute("SELECT COUNT(*) FROM saldo_pelanggan").fetchone()[0]
    cek("saldo_pelanggan bisa dibaca", saldo == 8, f"{saldo} baris")
    jt = con.execute("SELECT COUNT(*) FROM rekap_pencatat_transaksi").fetchone()[0]
    cek("rekap_pencatat_transaksi bisa dibaca", jt >= 1, f"{jt} baris")

    # saldo di view harus sama dengan SUM ledger, bukan angka lain
    beda = con.execute(
        """SELECT COUNT(*) FROM saldo_pelanggan v
           WHERE v.saldo_poin <> (
             SELECT COALESCE(SUM(jumlah_poin),0) FROM ledger_poin l
              WHERE l.id_pelanggan = v.id_pelanggan)"""
    ).fetchone()[0]
    cek("saldo view konsisten dengan ledger", beda == 0, f"beda={beda}")

    # ---------- 6. penjaga aktif & menolak ----------
    print("\n6. PENJAGA MENOLAK DATA SALAH")
    pid = con.execute(
        "SELECT id_pelanggan FROM ledger_poin GROUP BY id_pelanggan "
        "HAVING SUM(jumlah_poin) > 0 LIMIT 1"
    ).fetchone()
    if not pid:
        cek("ada pelanggan bersaldo untuk uji", False)
    else:
        pid = pid[0]
        saldo_pid = con.execute(
            "SELECT SUM(jumlah_poin) FROM ledger_poin WHERE id_pelanggan=?", (pid,)
        ).fetchone()[0]

        # tukar melebihi saldo -> harus ditolak
        try:
            con.execute("SAVEPOINT u1")
            con.execute(
                "INSERT INTO ledger_poin (id_ledger,id_pelanggan,jenis,jumlah_poin,"
                "sisa_poin,dibuat_pada) VALUES ('LDG-9998',?,'tukar',?,0,'2026-12-04')",
                (pid, -(saldo_pid + 1000)),
            )
            con.execute("RELEASE u1")
            cek("tolak tukar melebihi saldo", False, "justru DITERIMA")
        except sqlite3.IntegrityError:
            con.execute("ROLLBACK TO u1")
            con.execute("RELEASE u1")
            cek("tolak tukar melebihi saldo", True)

        # tukar dalam batas -> harus diterima, lalu dihapus (uji ini butuh
        # mematikan penjaga delete sebentar karena ledger append-only)
        try:
            con.execute("SAVEPOINT u2")
            con.execute(
                "INSERT INTO ledger_poin (id_ledger,id_pelanggan,jenis,jumlah_poin,"
                "sisa_poin,dibuat_pada) VALUES ('LDG-9997',?,'tukar',-1,0,'2026-12-04')",
                (pid,),
            )
            cek("terima tukar dalam batas saldo", True)
            con.execute("ROLLBACK TO u2")
            con.execute("RELEASE u2")
        except sqlite3.IntegrityError as e:
            con.execute("ROLLBACK TO u2")
            con.execute("RELEASE u2")
            cek("terima tukar dalam batas saldo", False, str(e))

        # update ledger -> harus ditolak (append-only)
        try:
            con.execute("SAVEPOINT u3")
            con.execute("UPDATE ledger_poin SET jumlah_poin=0 WHERE id_pelanggan=?", (pid,))
            con.execute("RELEASE u3")
            cek("tolak UPDATE ledger", False, "justru DITERIMA")
        except sqlite3.IntegrityError:
            con.execute("ROLLBACK TO u3")
            con.execute("RELEASE u3")
            cek("tolak UPDATE ledger", True)

        # delete ledger -> harus ditolak
        try:
            con.execute("SAVEPOINT u4")
            con.execute("DELETE FROM ledger_poin WHERE id_pelanggan=?", (pid,))
            con.execute("RELEASE u4")
            cek("tolak DELETE ledger", False, "justru DITERIMA")
        except sqlite3.IntegrityError:
            con.execute("ROLLBACK TO u4")
            con.execute("RELEASE u4")
            cek("tolak DELETE ledger", True)

        # ---------- 6b. FIFO REDEEM ----------
        # Inti aturan BR-LOY: tukar poin mengurangi sisa_poin batch earn
        # yang paling cepat kedaluwarsa. Kalau UPDATE ini diblokir, fitur
        # tukar poin mustahil dijalankan.
        print("\n6b. FIFO REDEEM (sisa_poin boleh berkurang, tidak boleh naik)")
        batch = con.execute(
            "SELECT id_ledger, sisa_poin FROM ledger_poin "
            "WHERE id_pelanggan=? AND jenis='masuk' AND sisa_poin>0 "
            "AND kedaluwarsa_pada > date('now') "
            "ORDER BY kedaluwarsa_pada LIMIT 1",
            (pid,),
        ).fetchone()

        if not batch:
            cek("ada batch earn aktif untuk uji FIFO", False)
        else:
            id_l, sisa_l = batch

            # (a) kurangi sisa_poin 1 -> HARUS DITERIMA (ini jalur FIFO legal)
            try:
                con.execute("SAVEPOINT f1")
                con.execute(
                    "UPDATE ledger_poin SET sisa_poin = sisa_poin - 1 WHERE id_ledger=?",
                    (id_l,),
                )
                con.execute("ROLLBACK TO f1")
                con.execute("RELEASE f1")
                cek("terima FIFO: sisa_poin berkurang", True, f"{id_l} -1")
            except sqlite3.IntegrityError as e:
                con.execute("ROLLBACK TO f1")
                con.execute("RELEASE f1")
                cek("terima FIFO: sisa_poin berkurang", False, str(e))

            # (b) naikkan sisa_poin -> HARUS DITOLAK (poin terpakai tidak
            # bisa dihidupkan lagi lewat jalur ini)
            try:
                con.execute("SAVEPOINT f2")
                con.execute(
                    "UPDATE ledger_poin SET sisa_poin = sisa_poin + 1 WHERE id_ledger=?",
                    (id_l,),
                )
                con.execute("ROLLBACK TO f2")
                con.execute("RELEASE f2")
                cek("tolak FIFO: sisa_poin dinaikkan", False, "justru DITERIMA")
            except sqlite3.IntegrityError:
                con.execute("ROLLBACK TO f2")
                con.execute("RELEASE f2")
                cek("tolak FIFO: sisa_poin dinaikkan", True)

            # (c) sisa_poin jadi negatif -> HARUS DITOLAK
            try:
                con.execute("SAVEPOINT f3")
                con.execute(
                    "UPDATE ledger_poin SET sisa_poin = -5 WHERE id_ledger=?", (id_l,)
                )
                con.execute("ROLLBACK TO f3")
                con.execute("RELEASE f3")
                cek("tolak FIFO: sisa_poin negatif", False, "justru DITERIMA")
            except sqlite3.IntegrityError:
                con.execute("ROLLBACK TO f3")
                con.execute("RELEASE f3")
                cek("tolak FIFO: sisa_poin negatif", True)

            # (d) ubah jumlah_poin lewat jalur FIFO -> HARUS DITOLAK
            # (celah kalau trigger hanya memeriksa sisa_poin)
            try:
                con.execute("SAVEPOINT f4")
                con.execute(
                    "UPDATE ledger_poin SET sisa_poin=sisa_poin-1, jumlah_poin=999 "
                    "WHERE id_ledger=?",
                    (id_l,),
                )
                con.execute("ROLLBACK TO f4")
                con.execute("RELEASE f4")
                cek("tolak FIFO: jumlah_poin diubah", False, "justru DITERIMA")
            except sqlite3.IntegrityError:
                con.execute("ROLLBACK TO f4")
                con.execute("RELEASE f4")
                cek("tolak FIFO: jumlah_poin diubah", True)

    # ---------- 6c. POIN KEDALUWARSA ----------
    # Scheduler sapu-poin bisa telat. Batch yang sudah lewat tanggal hangus
    # TIDAK boleh dihitung sebagai poin tersedia, walau belum disapu.
    print("\n6c. POIN KEDALUWARSA TIDAK BOLEH TERHITUNG TERSEDIA")
    ada_pel = con.execute("SELECT id_pelanggan FROM pelanggan LIMIT 1").fetchone()
    if not ada_pel:
        cek("ada pelanggan untuk uji kedaluwarsa", False, "tabel pelanggan kosong")
    else:
        target = ada_pel[0]
        try:
            con.execute("SAVEPOINT e1")
            con.execute(
                "INSERT INTO ledger_poin (id_ledger,id_pelanggan,jenis,jumlah_poin,"
                "sisa_poin,kedaluwarsa_pada,dibuat_pada) "
                "VALUES ('LDG-9990',?,'masuk',100,100,'2020-01-01','2020-01-01T00:00:00Z')",
                (target,),
            )
            tersedia = con.execute(
                "SELECT poin_tersedia FROM saldo_pelanggan WHERE id_pelanggan=?", (target,)
            ).fetchone()[0]
            cek(
                "batch kedaluwarsa tidak masuk poin_tersedia",
                tersedia == 0,
                f"poin_tersedia={tersedia} (harus 0, bukan 100)",
            )

            # tukar poin hangus -> harus DITOLAK walau SUM historis besar
            try:
                con.execute("SAVEPOINT e2")
                con.execute(
                    "INSERT INTO ledger_poin (id_ledger,id_pelanggan,jenis,jumlah_poin,"
                    "sisa_poin,dibuat_pada) VALUES ('LDG-9991',?,'tukar',-50,0,'2026-12-04')",
                    (target,),
                )
                con.execute("ROLLBACK TO e2")
                con.execute("RELEASE e2")
                cek("tolak tukar poin hangus", False, "justru DITERIMA")
            except sqlite3.IntegrityError:
                con.execute("ROLLBACK TO e2")
                con.execute("RELEASE e2")
                cek("tolak tukar poin hangus", True)
        finally:
            con.execute("ROLLBACK TO e1")
            con.execute("RELEASE e1")

    # ---------- 7. constraint dasar ----------
    print("\n7. CONSTRAINT DASAR")
    try:
        con.execute("SAVEPOINT c1")
        con.execute(
            "INSERT INTO pelanggan (id_pelanggan,nama,nomor_whatsapp) "
            "VALUES ('PLG-9999','Uji','bukan-angka')"
        )
        con.execute("RELEASE c1")
        cek("tolak nomor_whatsapp bukan angka", False, "justru DITERIMA")
    except sqlite3.IntegrityError:
        con.execute("ROLLBACK TO c1")
        con.execute("RELEASE c1")
        cek("tolak nomor_whatsapp bukan angka", True)

    try:
        con.execute("SAVEPOINT c2")
        con.execute(
            "INSERT INTO pelanggan (id_pelanggan,nama,nomor_whatsapp) "
            "VALUES ('PLG-9998','Uji','629999999998')"
        )
        con.execute("RELEASE c2")
        cek("terima pelanggan valid", True)
        con.execute("SAVEPOINT c3")
        con.execute("DELETE FROM pelanggan WHERE id_pelanggan='PLG-9998'")
        con.execute("RELEASE c3")
    except sqlite3.IntegrityError as e:
        cek("terima pelanggan valid", False, str(e))

    # nomor berawalan 0 (format lokal) harus ditolak, wajib 62
    try:
        con.execute("SAVEPOINT c4")
        con.execute(
            "INSERT INTO pelanggan (id_pelanggan,nama,nomor_whatsapp) "
            "VALUES ('PLG-9997','Uji','081234567890')"
        )
        con.execute("RELEASE c4")
        cek("tolak nomor berawalan 0", False, "justru DITERIMA")
    except sqlite3.IntegrityError:
        con.execute("ROLLBACK TO c4")
        con.execute("RELEASE c4")
        cek("tolak nomor berawalan 0", True)

    # nomor WhatsApp duplikat -> harus ditolak (satu orang satu akun)
    wa_ada = con.execute("SELECT nomor_whatsapp FROM pelanggan LIMIT 1").fetchone()
    if wa_ada:
        try:
            con.execute("SAVEPOINT c5")
            con.execute(
                "INSERT INTO pelanggan (id_pelanggan,nama,nomor_whatsapp) "
                "VALUES ('PLG-9996','Kembar',?)",
                (wa_ada[0],),
            )
            con.execute("RELEASE c5")
            cek("tolak nomor_whatsapp duplikat", False, "justru DITERIMA")
        except sqlite3.IntegrityError:
            con.execute("ROLLBACK TO c5")
            con.execute("RELEASE c5")
            cek("tolak nomor_whatsapp duplikat", True)

    # ---------- 8. ARITMETIKA NOTA ----------
    # total = subtotal - diskon + ppn + biaya_layanan - potongan_poin
    print("\n8. ARITMETIKA NOTA DITEGAKKAN")
    semua = con.execute("SELECT COUNT(*) FROM transaksi").fetchone()[0]
    sesuai = con.execute(
        "SELECT COUNT(*) FROM transaksi "
        "WHERE total + diskon + potongan_poin = subtotal + ppn + biaya_layanan"
    ).fetchone()[0]
    cek("semua nota produksi lolos rumus", sesuai == semua, f"{sesuai}/{semua}")

    # nota dengan total tidak seimbang -> harus ditolak
    try:
        con.execute("SAVEPOINT n1")
        con.execute(
            "INSERT INTO transaksi (id_transaksi,no_nota,subtotal,diskon,ppn,"
            "biaya_layanan,potongan_poin,total,jumlah_bayar) "
            "VALUES ('TRX-9990','UJI/1',100000,0,0,0,0,50000,100000)"
        )
        con.execute("RELEASE n1")
        cek("tolak nota total tidak seimbang", False, "justru DITERIMA")
    except sqlite3.IntegrityError:
        con.execute("ROLLBACK TO n1")
        con.execute("RELEASE n1")
        cek("tolak nota total tidak seimbang", True)

    # nota dengan potongan poin -> harus DITERIMA (jalur redeem di kasir)
    try:
        con.execute("SAVEPOINT n2")
        con.execute(
            "INSERT INTO transaksi (id_transaksi,no_nota,subtotal,diskon,ppn,"
            "biaya_layanan,potongan_poin,total,jumlah_bayar) "
            "VALUES ('TRX-9991','UJI/2',100000,0,0,0,3000,97000,97000)"
        )
        con.execute("ROLLBACK TO n2")
        con.execute("RELEASE n2")
        cek("terima nota dengan potongan poin", True, "100000-3000=97000")
    except sqlite3.IntegrityError as e:
        con.execute("ROLLBACK TO n2")
        con.execute("RELEASE n2")
        cek("terima nota dengan potongan poin", False, str(e))

    # nota dengan jumlah_bayar 0 -> HARUS DITERIMA.
    # Ini bukan kelonggaran, ini mengikuti kenyataan: seluruh nota hasil impor
    # Majoo punya jumlah_bayar = 0 karena nilai bayar tidak ikut terekspor.
    try:
        con.execute("SAVEPOINT n3")
        con.execute(
            "INSERT INTO transaksi (id_transaksi,no_nota,subtotal,diskon,ppn,"
            "biaya_layanan,potongan_poin,total,jumlah_bayar) "
            "VALUES ('TRX-9992','UJI/3',100000,0,0,0,0,100000,0)"
        )
        con.execute("ROLLBACK TO n3")
        con.execute("RELEASE n3")
        cek("terima nota impor Majoo (jumlah_bayar=0)", True)
    except sqlite3.IntegrityError as e:
        con.execute("ROLLBACK TO n3")
        con.execute("RELEASE n3")
        cek("terima nota impor Majoo (jumlah_bayar=0)", False, str(e))

    # ---------- 9. INDEX DIPAKAI (bukan full scan) ----------
    print("\n9. RENCANA QUERY (index terpakai)")
    paket = [
        ("lookup pelanggan by WA",
         "SELECT * FROM pelanggan WHERE nomor_whatsapp='628111111111'"),
        ("riwayat nota per pelanggan",
         "SELECT * FROM transaksi WHERE id_pelanggan='PLG-0008' "
         "ORDER BY dibuat_pada DESC"),
        ("hitung saldo per pelanggan",
         "SELECT SUM(jumlah_poin) FROM ledger_poin WHERE id_pelanggan='PLG-0008'"),
        ("FIFO redeem",
         "SELECT id_ledger FROM ledger_poin WHERE id_pelanggan='PLG-0008' "
         "AND jenis='masuk' AND sisa_poin>0 ORDER BY kedaluwarsa_pada LIMIT 1"),
    ]
    for nama, q in paket:
        plan = " ".join(r[-1] for r in con.execute("EXPLAIN QUERY PLAN " + q))
        pakai_index = "USING INDEX" in plan or "USING COVERING INDEX" in plan
        full_scan = "SCAN " in plan and "USING INDEX" not in plan
        cek(f"{nama}: pakai index", pakai_index and not full_scan, plan[:90])

    con.close()

    print(f"\n{'='*50}")
    print(f"LOLOS: {lolos}   GAGAL: {gagal}")
    if gagal:
        print("ADA YANG GAGAL")
        return 1
    print("SEMUA LOLOS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
