// ============================================================
// Route API Impor Majoo, Kataloji CRM
// ============================================================
// Dispatcher. Admin dicek SEKALI di sini, lalu data diimpor
// sesuai DATA_BACKEND:
//   sqlite   -> lokal dev (tulisImporMajooSqlite)
//   supabase -> produksi (tulisImporMajoo via RPC)
// ============================================================

import { wajibAdmin } from "@/lib/supabase/izin-admin";
import { pakaiSqlite } from "@/lib/backend";

export async function POST(request: Request) {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;

  if (pakaiSqlite()) {
    const { handlePost } = await import("@/lib/backend/sqlite/impor-majoo");
    return handlePost(request);
  }
  const { handlePost } = await import("@/lib/backend/supabase/impor-majoo");
  return handlePost(request);
}

export const runtime = "nodejs";
