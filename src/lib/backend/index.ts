// ============================================================
// Pemilih Backend Data, Kataloji CRM
// ============================================================
// Satu-satunya titik keputusan backend data bisnis. Route TIDAK
// boleh memanggil Supabase/SQLite langsung, selalu lewat helper di sini.
//
// DATA_BACKEND=sqlite   -> lokal dev (d1/kataloji.db, seed dummy)
// DATA_BACKEND=supabase -> produksi (Supabase)
// DATA_BACKEND kosong / tidak diset -> default SUPABASE (aman buat Vercel)
//
// Auth + role TETAP Supabase Auth di kedua mode. Cron tetap dual-auth.
// ============================================================

export type DataBackend = "supabase" | "sqlite";

/**
 * Baca backend aktif dari env proses.
 * Hanya nilai "sqlite" yang memilih SQLite; sisanya (kosong, "supabase",
 * atau nilai tak dikenal apa pun) jatuh ke Supabase.
 */
export function bacaBackend(): DataBackend {
  const raw = process.env.DATA_BACKEND?.trim().toLowerCase();
  return raw === "sqlite" ? "sqlite" : "supabase";
}

/** True bila proses ini berjalan memakai SQLite lokal. */
export function pakaiSqlite(): boolean {
  return bacaBackend() === "sqlite";
}
