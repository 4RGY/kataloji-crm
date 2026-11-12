/**
 * Uji modul bersama `src/lib/sumber.ts` dan `src/lib/ekspor-csv.ts`.
 *
 * KENAPA DUA MODUL INI DIUJI BERSAMA
 * Keduanya lahir dari masalah yang sama jenisnya: satu daftar/aturan yang
 * ditulis ulang di banyak tempat lalu tidak sinkron. Untuk `sumber`, daftar
 * `crm_pos` sempat hilang di dua dari tiga tempat sehingga transaksi KITAPOS
 * tampil sebagai teks mentah dan filter `?source=crm_pos` ditolak HTTP 400.
 * Untuk CSV, isi sel yang mengandung koma atau tanda kutip bisa merusak
 * seluruh kolom kalau tidak di-escape.
 *
 * Jalankan: npx tsx scripts/uji-sumber-csv.mts
 */

import { SUMBER, SUMBER_LABEL, labelSumber, sumberDikenal, jamKedatanganDiketahui } from "../src/lib/sumber";
import { namaBerkasBertanggal, susunCsv } from "../src/lib/ekspor-csv";

let lulus = 0;
let gagal = 0;

function sama(nama: string, dapat: unknown, harap: unknown) {
  const a = JSON.stringify(dapat);
  const b = JSON.stringify(harap);
  if (a === b) {
    lulus++;
  } else {
    gagal++;
    console.log(`  GAGAL  ${nama}`);
    console.log(`         dapat: ${a}`);
    console.log(`         harap: ${b}`);
  }
}

function benar(nama: string, nilai: boolean) {
  sama(nama, nilai, true);
}

// ======================= daftar sumber =======================

benar("crm_pos termasuk sumber yang dikenal", sumberDikenal("crm_pos"));
benar("crm_manual termasuk sumber yang dikenal", sumberDikenal("crm_manual"));
benar("majoo_import termasuk sumber yang dikenal", sumberDikenal("majoo_import"));
benar("majoo_parallel termasuk sumber yang dikenal", sumberDikenal("majoo_parallel"));
benar("csv_import termasuk sumber yang dikenal", sumberDikenal("csv_import"));
benar("sumber karangan ditolak", !sumberDikenal("kitapos_api"));
benar("string kosong ditolak", !sumberDikenal(""));
benar("spasi saja ditolak", !sumberDikenal("   "));

// Setiap sumber yang sah WAJIB punya label. Kalau tidak, tabel Log Transaksi
// akan menampilkan nama kolom mentah seperti "crm_pos" ke kasir.
for (const s of SUMBER) {
  benar(`sumber ${s} punya label`, typeof SUMBER_LABEL[s] === "string" && SUMBER_LABEL[s].length > 0);
}
sama("label crm_pos bukan teks mentah", SUMBER_LABEL.crm_pos === "crm_pos", false);
sama("label sumber tak dikenal jatuh ke teks aslinya", labelSumber("entah"), "entah");
sama("label null jadi Tidak tercatat", labelSumber(null), "Tidak tercatat");
sama("label string kosong jadi Tidak tercatat", labelSumber("  "), "Tidak tercatat");

// Dua jalur (Dashboard dan Analitik) harus sepakat soal crm_pos. Sebelum
// perbaikan, Dashboard bilang "diketahui" dan Analitik bilang "tidak".
benar("crm_pos jam kedatangannya diketahui", jamKedatanganDiketahui({ source: "crm_pos" }));
benar("crm_manual jam kedatangannya diketahui", jamKedatanganDiketahui({ source: "crm_manual" }));
benar("majoo_import jam kedatangannya TIDAK diketahui", !jamKedatanganDiketahui({ source: "majoo_import" }));
benar("csv_import jam kedatangannya TIDAK diketahui", !jamKedatanganDiketahui({ source: "csv_import" }));
benar("source kosong tidak diketahui", !jamKedatanganDiketahui({ source: "  " }));

// ======================= susunCsv =======================

sama(
  "header dan satu baris",
  susunCsv(["Nama", "Poin"], [["Sinta", 12]]),
  '"Nama","Poin"\r\n"Sinta","12"',
);

sama(
  "nama berkoma tetap di satu sel",
  susunCsv(["Nama"], [["Sinta, S.Pd"]]),
  '"Nama"\r\n"Sinta, S.Pd"',
);

sama(
  "tanda kutip digandakan sesuai RFC 4180",
  susunCsv(["Nama"], [['Kedai "Kopi" Senja']]),
  '"Nama"\r\n"Kedai ""Kopi"" Senja"',
);

sama(
  "baris baru di dalam sel tidak memecah baris",
  susunCsv(["Alamat"], [["Jl. Mawar 1\nRT 02"]]),
  '"Alamat"\r\n"Jl. Mawar 1\nRT 02"',
);

sama(
  "null dan undefined jadi sel kosong, bukan tulisan null",
  susunCsv(["A", "B", "C"], [[null, undefined, "isi"]]),
  '"A","B","C"\r\n"","","isi"',
);

sama(
  "angka nol tetap ditulis",
  susunCsv(["Poin"], [[0]]),
  '"Poin"\r\n"0"',
);

sama(
  "header saja tanpa baris data",
  susunCsv(["Nama"], []),
  '"Nama"',
);

benar(
  "setiap baris punya jumlah sel sama",
  (() => {
    const isi = susunCsv(["A", "B"], [["1", "2"], ["3", "4"]]);
    return isi.split("\r\n").every((b) => (b.match(/","/g) ?? []).length === 1);
  })(),
);

// ======================= nama berkas =======================

sama(
  "nama berkas memakai tanggal lokal",
  namaBerkasBertanggal("pelanggan", new Date(2026, 0, 5)),
  "pelanggan-20260105.csv",
);
sama(
  "bulan dan tanggal diberi nol depan",
  namaBerkasBertanggal("pelanggan", new Date(2026, 8, 9)),
  "pelanggan-20260909.csv",
);

console.log("");
console.log(`=== ${lulus} LULUS, ${gagal} GAGAL ===`);
process.exitCode = gagal === 0 ? 0 : 1;
