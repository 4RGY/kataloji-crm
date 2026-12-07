// ============================================================
// Route API Promo, Kataloji CRM
// ============================================================
// Dispatcher. Autentikasi (admin/manager) dicek di sini SEKALI, lalu
// data promo diambil sesuai DATA_BACKEND:
//   sqlite   -> lokal dev (d1/kataloji.db)
//   supabase -> produksi (default)
//
// Logika tiap backend ada di src/lib/backend/<backend>/promo.ts
// ============================================================

import { wajibAdmin } from "@/lib/supabase/izin-admin";
import { pakaiSqlite } from "@/lib/backend";

async function handler() {
  return pakaiSqlite()
    ? await import("@/lib/backend/sqlite/promo")
    : await import("@/lib/backend/supabase/promo");
}

export async function GET() {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;
  const { handleGet } = await handler();
  return handleGet();
}

export async function POST(request: Request) {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;
  const { handlePost } = await handler();
  return handlePost(request);
}

export async function PATCH(request: Request) {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;
  const { handlePatch } = await handler();
  return handlePatch(request);
}

export async function DELETE(request: Request) {
  const izin = await wajibAdmin();
  if (!izin.ok) return izin.respons;
  const { handleDelete } = await handler();
  return handleDelete(request);
}
