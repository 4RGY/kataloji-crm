// ============================================================
// Route API Pencocokan, Kataloji CRM
// ============================================================
// Dispatcher. Admin dicek SEKALI di sini, lalu data diproses
// sesuai DATA_BACKEND:
//   sqlite   -> lokal dev (d1/kataloji.db)
//   supabase -> produksi (default)
// ============================================================

import { wajibAdmin } from "@/lib/supabase/izin-admin";
import { pakaiSqlite } from "@/lib/backend";

export async function GET() {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;

  if (pakaiSqlite()) {
    const { handleGet } = await import("@/lib/backend/sqlite/pencocokan");
    return handleGet();
  }
  const { handleGet } = await import("@/lib/backend/supabase/pencocokan");
  return handleGet();
}

export async function POST(request: Request) {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;

  if (pakaiSqlite()) {
    const { handlePost } = await import("@/lib/backend/sqlite/pencocokan");
    return handlePost(request);
  }
  const { handlePost } = await import("@/lib/backend/supabase/pencocokan");
  return handlePost(request);
}
