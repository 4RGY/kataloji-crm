// ============================================================
// Ekspor CSV
//
// Dipakai halaman Pelanggan untuk mengeluarkan daftar ke berkas yang bisa
// dibuka Excel/Sheets. Sebelum ini satu-satunya ekspor adalah PDF di halaman
// Laporan dan Analitik, jadi kerja segmentasi (mis. "siapa yang poinnya mau
// hangus") harus disalin manual.
//
// Aturan yang dipegang di sini:
// - Pemisah koma, bukan titik koma. Excel lokal Indonesia kadang minta titik
//   koma, tapi koma lebih portable dan tetap terbaca.
// - Setiap sel dibungkus tanda kutip. Ini menghindari kerusakan saat nama
//   pelanggan mengandung koma.
// - Tanda kutip di dalam sel digandakan (""), sesuai RFC 4180.
// - Baris diberi awalan BOM UTF-8 supaya Excel di Windows tidak mengubah
//   huruf beraksen jadi simbol aneh.
// - Nilai null/undefined jadi sel kosong, bukan tulisan "null".
// ============================================================

/** Bungkus satu sel sesuai RFC 4180. */
function sel(nilai: string | number | null | undefined): string {
  if (nilai === null || nilai === undefined) return '""';
  const teks = String(nilai).replace(/"/g, '""');
  return `"${teks}"`;
}

/** Susun isi CSV dari header dan baris data. */
export function susunCsv(
  header: readonly string[],
  baris: readonly (readonly (string | number | null | undefined)[])[],
): string {
  const garis = [
    header.map(sel).join(","),
    ...baris.map((b) => b.map(sel).join(",")),
  ];
  return garis.join("\r\n");
}

/**
 * Picu unduhan berkas di browser.
 *
 * Dipisah dari `susunCsv` supaya penyususan isi bisa diuji tanpa DOM.
 */
export function unduhCsv(namaBerkas: string, isi: string): void {
  // BOM UTF-8: tanpa ini Excel di Windows membaca berkas sebagai ANSI dan
  // karakter non-ASCII rusak.
  const blob = new Blob(["\uFEFF" + isi], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const tautan = document.createElement("a");
  tautan.href = url;
  tautan.download = namaBerkas;
  document.body.appendChild(tautan);
  tautan.click();
  document.body.removeChild(tautan);
  // Beri jeda sesaat sebelum dilepas, kalau tidak Safari membatalkan unduhan.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nama berkas dengan tanggal, supaya ekspor berulang tidak saling menimpa. */
export function namaBerkasBertanggal(dasar: string, tanggal = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${tanggal.getFullYear()}${p(tanggal.getMonth() + 1)}${p(tanggal.getDate())}`;
  return `${dasar}-${stamp}.csv`;
}
