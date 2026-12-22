// ============================================================
// Pembuat kode urut untuk tabel yang ID-nya teks (bukan UUID)
// ============================================================
// Sebagian tabel Supabase memakai PRIMARY KEY teks tanpa default
// (menu.id_menu, promo.id_promo, transaksi.id_transaksi). Nomornya
// TIDAK boleh ditebak dengan max+1: live sudah punya fungsi resmi
// `generate_id(p_kunci)` yang menaikkan tabel `penomoran` secara
// atomik (PLG/TRX/MNU/PRM/KAM/...). Memakai max+1 akan membuat
// `penomoran` melenceng dan kode berikutnya bisa bentrok.
// ============================================================

type KlienRpc = {
  rpc: (
    nama: string,
    argumen: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

const POLA_KODE = /^[A-Z]{3}-\d{4,}$/;

/** Validasi keluaran generate_id. Murni, supaya bisa diuji tanpa jaringan. */
export function bacaKode(data: unknown, kunci: string): string {
  const kode = typeof data === "string" ? data.trim() : "";
  if (!POLA_KODE.test(kode)) {
    throw new Error(
      `generate_id("${kunci}") tidak mengembalikan kode yang sah: ${JSON.stringify(data)}`,
    );
  }
  return kode;
}

/** Kode berikutnya dari mekanisme resmi live (menaikkan tabel penomoran). */
export async function kodeBerikutnya(klien: KlienRpc, kunci: string): Promise<string> {
  const { data, error } = await klien.rpc("generate_id", { p_kunci: kunci });
  if (error) throw new Error(error.message);
  return bacaKode(data, kunci);
}
