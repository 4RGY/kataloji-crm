// ============================================================
// Route API Tukar Poin, Kataloji CRM
// ============================================================
// POST /api/poin/redeem
// Body: { pelanggan_id: string, poin: number }
// Tukar poin pelanggan secara FIFO. Menulis baris 'tukar' ke ledger_poin.
// Otorisasi: wajib sesi + role staf (tetap Supabase).
// Sumber data kini SQLite. Logika tukar ada di src/lib/db/poin.ts.
// ============================================================

import { NextResponse } from "next/server";
import { getDb, bacaSaldoPoin } from "@/lib/db";
import { tukarPoin } from "@/lib/db/poin";

const PLG_ID = /^PLG-\d{4,}$/;
const ROLES_STAFF = new Set(["admin", "manager", "kasir"]);

/**
 * Handler tukar poin POST untuk backend SQLite (lokal dev).
 * Sesi login sudah dicek di dispatcher; user dilempar ke sini
 * untuk membaca role staf dari tabel pengguna SQLite.
 */
export async function handlePost(
  request: Request,
  user: { id: string; email?: string },
) {
  // Role staf dibaca dari SQLite (pengguna), dicocokkan lewat email.
  const email = user.email?.toLowerCase() ?? "";
  const pengguna = email
    ? (getDb()
        .prepare(`SELECT id_pengguna, peran, nama FROM pengguna WHERE lower(email) = ?`)
        .get(email) as { id_pengguna: string; peran: string; nama: string } | undefined)
    : undefined;

  if (!pengguna || !ROLES_STAFF.has(pengguna.peran)) {
    return NextResponse.json({ error: "Akun ini tidak berwenang menukar poin." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Data penukaran tidak valid." }, { status: 400 });
  }

  const { pelanggan_id, poin } = body as Record<string, unknown>;
  if (typeof pelanggan_id !== "string" || !PLG_ID.test(pelanggan_id)) {
    return NextResponse.json({ error: "Pelanggan tidak valid." }, { status: 400 });
  }
  if (typeof poin !== "number" || !Number.isSafeInteger(poin) || poin < 5) {
    return NextResponse.json({ error: "Minimal penukaran adalah 5 poin." }, { status: 400 });
  }

  const sebelum = bacaSaldoPoin(pelanggan_id);
  if (!sebelum) {
    return NextResponse.json({ error: "Pelanggan tidak ditemukan." }, { status: 404 });
  }
  const saldoSebelum = sebelum.saldo_poin;

  const hasil = tukarPoin(pelanggan_id, poin, null);
  if (!hasil.ok) {
    return NextResponse.json(
      { error: hasil.pesan ?? "Penukaran poin gagal diproses." },
      { status: 400 },
    );
  }

  const sesudah = bacaSaldoPoin(pelanggan_id);
  const saldoSesudah = sesudah?.saldo_poin ?? saldoSebelum;

  return NextResponse.json({
    ok: true,
    poin_ditukar: hasil.terpakai,
    saldo_sebelum: saldoSebelum,
    saldo_poin: saldoSesudah,
  });
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
