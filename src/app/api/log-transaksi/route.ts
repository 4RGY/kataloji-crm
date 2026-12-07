// ============================================================
// Route API Log Transaksi, Kataloji CRM
// ============================================================
// Dispatcher. Autentikasi (admin) dicek di sini SEKALI, lalu
// data bisnis diambil sesuai DATA_BACKEND:
//   sqlite   -> lokal dev (d1/kataloji.db)
//   supabase -> produksi (default)
//
// Logika kueri tiap backend ada di src/lib/backend/<backend>/log-transaksi.ts
// ============================================================

import { wajibAdmin } from "@/lib/supabase/izin-admin";
import { pakaiSqlite } from "@/lib/backend";

export async function GET(request: Request) {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;

  if (pakaiSqlite()) {
    const { handleGet } = await import("@/lib/backend/sqlite/log-transaksi");
    return handleGet(request);
  }
  const { handleGet } = await import("@/lib/backend/supabase/log-transaksi");
  return handleGet(request);
}
