// ============================================================
// Daftar sumber transaksi, Kataloji CRM
//
// Sebelum modul ini ada, daftar `source` ditulis di tiga tempat dan
// ketiganya berbeda isi. Waktu `crm_pos` ditambahkan, hanya satu yang
// ikut diperbarui:
//
//   - analitik.ts          -> tidak mengenal crm_pos, akibatnya "Omzet per
//                             jam" selalu mengaku belum ada data padahal
//                             transaksi crm_pos sudah banyak.
//   - log-transaksi route  -> menolak ?source=crm_pos dengan HTTP 400.
//   - log-transaksi page   -> menampilkan teks mentah "crm_pos" karena
//                             tidak punya labelnya.
//
// Satu aturan, satu tempat. Kalau nanti ada sumber baru, cukup tambahkan
// di sini dan ketiga pemakainya ikut menyesuaikan sendiri.
// ============================================================

/** Semua sumber yang dikenal sistem. Urut sesuai kemunculan di UI. */
export const SUMBER = [
  "crm_manual",
  "crm_pos",
  "majoo_import",
  "majoo_parallel",
  "csv_import",
] as const;

export type Sumber = (typeof SUMBER)[number];

/** Label yang dibaca manusia, dipakai dropdown filter dan kolom tabel. */
export const SUMBER_LABEL: Record<Sumber, string> = {
  crm_manual: "CRM manual",
  crm_pos: "KITAPOS",
  majoo_import: "Impor Majoo",
  majoo_parallel: "Paralel Majoo",
  csv_import: "CSV",
};

/** Apakah `nilai` termasuk sumber yang dikenal. */
export function sumberDikenal(nilai: string | null | undefined): nilai is Sumber {
  const s = (nilai ?? "").trim();
  return (SUMBER as readonly string[]).includes(s);
}

/** Label aman: yang tidak dikenal tetap ditampilkan apa adanya. */
export function labelSumber(nilai: string | null | undefined): string {
  const s = (nilai ?? "").trim();
  if (!s) return "Tidak tercatat";
  return sumberDikenal(s) ? SUMBER_LABEL[s] : s;
}

/**
 * Sumber yang JAM-nya benar-benar jam kedatangan pelanggan.
 *
 * Kasir yang mencatat saat pelanggan membayar menghasilkan `created_at`
 * yang berarti jam kedatangan: `crm_manual` (transaksi CRM), `crm_pos`
 * (kasir mencatat struk KITAPOS saat melayani), dan `majoo_parallel`
 * (pencatatan berjalan bersamaan dengan Majoo).
 *
 * Impor Majoo dan CSV hanya membawa TANGGAL laporan, sehingga
 * `created_at`-nya adalah jam impor: sembilan struk yang diimpor sekaligus
 * semuanya berstempel jam yang sama. Jam itu bukan jam ramai, jadi tidak
 * boleh ikut dihitung.
 *
 * Transaksi lama tanpa `source` sengaja TIDAK masuk daftar ini: menebaknya
 * sebagai jam kedatangan berarti menampilkan jam impor sebagai jam ramai.
 */
const SUMBER_JAM_DIKETAHUI = new Set<string>([
  "crm_manual",
  "crm_pos",
  "majoo_parallel",
]);

/** Apakah jam transaksi ini berarti jam kedatangan, bukan jam impor. */
export function jamKedatanganDiketahui(t: {
  source?: string | null;
}): boolean {
  return SUMBER_JAM_DIKETAHUI.has((t.source ?? "").trim());
}
