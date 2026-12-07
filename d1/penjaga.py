"""
Penjaga integritas ledger poin.

Definisi trigger disimpan di SINI, bukan hasil parsing schema.sql.
Alasan: badan trigger mengandung titik koma, sehingga pemecahan string
berdasarkan ';' merusak sintaks. Satu sumber definisi yang eksplisit jauh
lebih aman daripada parsing rapuh.

Dipakai oleh:
  - init_db.py         -> pasang saat database dibuat
  - import_baseline.py -> lepas selama import, pasang ulang setelah commit
  - pengujian          -> verifikasi penjaga benar-benar menolak data salah
"""

PENJAGA = {
    # CHECK per-baris tidak bisa memeriksa saldo akumulasi seluruh pelanggan,
    # jadi ini wajib trigger. Mencegah saldo poin jadi minus.
    #
    # PENTING: yang diperiksa adalah poin yang MASIH BERLAKU, bukan total
    # historis. Poin yang sudah lewat kedaluwarsa tapi belum disapu scheduler
    # tidak boleh dipakai tukar. Membandingkan ke SUM(jumlah_poin) akan
    # meloloskan penukaran poin hangus (lihat bug yang sama di view).
    "cegah_saldo_minus": """
CREATE TRIGGER cegah_saldo_minus
BEFORE INSERT ON ledger_poin
WHEN NEW.jenis = 'tukar'
BEGIN
  SELECT CASE
    WHEN (SELECT COALESCE(SUM(sisa_poin), 0)
            FROM ledger_poin
           WHERE id_pelanggan = NEW.id_pelanggan
             AND jenis = 'masuk'
             AND sisa_poin > 0
             AND kedaluwarsa_pada > date('now')) + NEW.jumlah_poin < 0
    THEN RAISE(ABORT, 'poin tersedia tidak cukup untuk penukaran ini')
  END;
END
""",
    # Ledger itu jejak audit. Yang TIDAK BOLEH berubah: identitas baris
    # (siapa, berapa poin mutasi, jenis, kapan terbit/kedaluwarsa).
    #
    # TAPI `sisa_poin` WAJIB boleh berkurang. Itu pointer FIFO: saat pelanggan
    # tukar poin, batch earn yang paling cepat kedaluwarsa dikurangi sisanya
    # (meniru fungsi tukar_poin() Supabase, ledger-poin.sql line 128).
    # Kalau update ini diblokir total, FIFO redeem mustahil jalan.
    #
    # Jadi trigger ini hanya menolak update yang:
    #   - mengubah jumlah_poin  (nilai mutasi = permanen)
    #   - mengubah jenis / id_pelanggan / id_transaksi (identitas baris)
    #   - mengubah kedaluwarsa_pada (jadwal hangus = permanen)
    #   - MENAIKKAN sisa_poin (sisa hanya boleh berkurang, bukan dikembalikan)
    #   - membuat sisa_poin negatif
    "ledger_tidak_boleh_diubah": """
CREATE TRIGGER ledger_tidak_boleh_diubah
BEFORE UPDATE ON ledger_poin
WHEN NEW.jumlah_poin     <> OLD.jumlah_poin
  OR NEW.jenis           <> OLD.jenis
  OR NEW.id_pelanggan    <> OLD.id_pelanggan
  OR NEW.id_transaksi    <> OLD.id_transaksi
  OR NEW.kedaluwarsa_pada <> OLD.kedaluwarsa_pada
  OR NEW.sisa_poin        > OLD.sisa_poin
  OR NEW.sisa_poin        < 0
BEGIN
  SELECT RAISE(ABORT, 'ledger poin bersifat append-only (kecuali sisa_poin untuk FIFO, hanya boleh berkurang)');
END
""",
    "ledger_tidak_boleh_dihapus": """
CREATE TRIGGER ledger_tidak_boleh_dihapus
BEFORE DELETE ON ledger_poin
BEGIN
  SELECT RAISE(ABORT, 'ledger poin bersifat append-only, tidak boleh dihapus');
END
""",
}


def pasang(con, if_not_exists=True):
    """Pasang penjaga. Default aman untuk dipanggil berulang."""
    for ddl in PENJAGA.values():
        sql = ddl.strip()
        if if_not_exists:
            sql = sql.replace("CREATE TRIGGER", "CREATE TRIGGER IF NOT EXISTS", 1)
        con.execute(sql)


def lepas(con):
    """Lepas penjaga. Hanya untuk keperluan import/migrasi."""
    for nama in PENJAGA:
        con.execute(f"DROP TRIGGER IF EXISTS {nama}")


def terpasang(con):
    """Daftar nama penjaga yang benar-benar ada di database."""
    q = (
        "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN "
        "(" + ",".join("?" * len(PENJAGA)) + ") ORDER BY name"
    )
    return [r[0] for r in con.execute(q, tuple(PENJAGA))]
