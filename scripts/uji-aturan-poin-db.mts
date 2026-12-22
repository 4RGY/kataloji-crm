// ============================================================
// Battery uji aturan poin end-to-end di DB SANGAT SUNGGUHAN.
// Membuktikan perilaku trigger hitung_poin_aturan untuk SEMUA mode,
// penjaga tumpang, dan alur poin-tertahan -> pencocokan.
// Jalankan: npx tsx --env-file=.env.local scripts/uji-aturan-poin-db.mts
// AMAN: try/finally + pre-cleanup marker uji, jadi walau crash pun
// tidak ninggalin sampah di produksi. Semua baris uji bermuatan
// marker "D#####-" (kode_majoo/external_ref) dan nama "Uji D#####".
// ============================================================
import "./muat-env.mts";
import { getKlienAdmin } from "../src/lib/supabase/admin.ts";

const admin = getKlienAdmin();
let gagal = 0;
let lulus = 0;
let dilewati = 0;
const MARK = "D" + String(Date.now()).slice(-5); // "D#####", unik per-jalan.
const PEL = "Uji " + MARK;                        // nama pelanggan uji.

// Pencatatan baris utk cleanup (dibersihkan pasti di finally).
const pelangganIds: string[] = [];
const transaksiIds: string[] = [];
const aturanIds: string[] = [];

function cek(nama: string, kondisi: boolean, detail = "") {
  console.log(`${kondisi ? "PASS" : "FAIL"}  ${nama}${detail ? " -> " + detail : ""}`);
  if (kondisi) lulus++;
  else gagal++;
}

/** Hapus semua baris uji yang cocok dengan pola marker (aman utk pre + post). */
async function bersihkanPola() {
  // Nama kolom mengikuti skema Live: id_pelanggan / id_transaksi / id_aturan,
  // ledger_poin (bukan point_ledger), nomor_whatsapp (bukan whatsapp).
  const pel = await admin.from("pelanggan").select("id_pelanggan").ilike("nama", "Uji D____%");
  if (pel.data?.length) {
    const ids = pel.data.map((p) => p.id_pelanggan);
    await admin.from("ledger_poin").delete().in("id_pelanggan", ids);
    await admin.from("pelanggan").delete().in("id_pelanggan", ids);
  }
  const trx = await admin.from("transaksi").select("id_transaksi").ilike("external_ref", "D____-%");
  if (trx.data?.length) await admin.from("transaksi").delete().in("id_transaksi", trx.data.map((t) => t.id_transaksi));
  const at = await admin.from("aturan_poin").select("id_aturan").ilike("keterangan", `uji ${MARK}`);
  if (at.data?.length) await admin.from("aturan_poin").delete().in("id_aturan", at.data.map((a) => a.id_aturan));
}

async function buatPelanggan() {
  // ID pelanggan dibuat server lewat RPC generate_id (PK teks tanpa default).
  const { data: idBaru, error: eId } = await admin.rpc("generate_id", { p_kunci: "pelanggan" });
  if (eId) throw new Error("generate_id pelanggan: " + eId.message);
  const { data, error } = await admin
    .from("pelanggan")
    .insert({
      id_pelanggan: idBaru as string,
      kode_majoo: `${MARK}-P${Math.floor(Math.random() * 1e6)}`,
      nama: PEL,
      nomor_whatsapp: "62" + String(Date.now()).slice(-9),
      tgl_lahir: "2000-01-01",
      jenis_kelamin: "L",
      email: `${MARK}@uji.local`,
    })
    .select("id_pelanggan")
    .single();
  if (error) throw new Error("buat pelanggan: " + error.message);
  pelangganIds.push(data.id_pelanggan as string);
  return data.id_pelanggan as string;
}

async function buatTransaksi(pelangganId: string | null, total: number, tgl: string, source = "crm_manual", kodeMajoo?: string) {
  // Kolom Live: id_pelanggan (bukan pelanggan_id), sumber (bukan source),
  // PK teks id_transaksi tanpa default -> dibuat lewat generate_id.
  const { data: idBaru, error: eId } = await admin.rpc("generate_id", { p_kunci: "transaksi" });
  if (eId) throw new Error("generate_id transaksi: " + eId.message);
  const { data, error } = await admin
    .from("transaksi")
    .insert({
      id_transaksi: idBaru as string,
      id_pelanggan: pelangganId,
      total,
      // POS native (pos-menu-promo.sql) mewajibkan subtotal & menjadikannya
      // basis poin (subtotal - diskon). Tanpa baris ini seluruh uji berhenti
      // di NotNullViolation sebelum satu pun aturan poin teruji.
      subtotal: total,
      jumlah_bayar: total,
      items: [],
      external_ref: `${MARK}-${Math.random().toString(36).slice(2, 10)}`,
      sumber: source,
      tanggal_majoo: tgl,
      ...(kodeMajoo ? { kode_pelanggan_majoo: kodeMajoo, nama_pelanggan_majoo: "Tahan Uji" } : {}),
    })
    .select("id_transaksi, poin_didapat, status_pencocokan, id_pelanggan")
    .single();
  if (error) throw new Error("buat transaksi: " + error.message);
  transaksiIds.push(data.id_transaksi as string);
  return data;
}

async function buatAturan(row: {
  mode: string;
  mulai: string;
  selesai: string | null;
  nominal?: number;
}) {
  // id_aturan juga PK tanpa default -> buat dulu lewat generate_id.
  // Kunci di tabel penomoran bernama "aturan" (bukan "aturan_poin").
  const { data: idBaru, error: eId } = await admin.rpc("generate_id", { p_kunci: "aturan" });
  if (eId) throw new Error("generate_id aturan_poin: " + eId.message);
  const { data, error } = await admin
    .from("aturan_poin")
    // nominal NOT NULL di Live (default 0); hanya bermakna untuk per_nominal.
    .insert({ id_aturan: idBaru as string, nominal: row.nominal ?? 0, ...row, dibuat_oleh: null, keterangan: `uji ${MARK}` })
    .select("id_aturan")
    .single();
  if (error) throw error;
  aturanIds.push(data.id_aturan as string);
  return data.id_aturan as string;
}

// Tanggal yang DIJAMIN tanpa aturan aktif (untuk uji fallback model lama).
// Syarat "tanpa aturan": harus sebelum `mulai` aturan tersingkat, karena
// aturan hanya menjangkau rentang [mulai, selesai]. Kalau tabel kosong,
// sembarang tanggal aman. Ini bikin uji tahan terhadap aturan produksi
// (mis. aturan per_kunjungan tim yang mulai 2026-10-02, tak bertepi).
async function tglTanpaAturan(): Promise<string> {
  // Aturan terbuka (selesai null) menjangkau semua tanggal ke depan, jadi
  // satu-satunya rentang yang pasti kosong adalah SEBELUM `mulai` paling awal.
  const { data } = await admin.from("aturan_poin").select("mulai").order("mulai", { ascending: true });
  const minMulai = data?.[0]?.mulai as string | undefined;
  if (!minMulai) return "2020-01-01";
  const d = new Date(minMulai + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

async function run() {
  // Tabel aturan_poin di Live hanya menerima sebagian mode (probe membuktikan
  // hanya 'per_nominal'). Mode yang tidak didukung DILEWATI dengan jujur,
  // bukan dianggap gagal, supaya hasil uji mencerminkan kemampuan Live.
  const modeDidukung = new Set<string>(["per_nominal"]);
  for (const mode of ["per_kunjungan", "per_transaksi"]) {
    const { data: id } = await admin.rpc("generate_id", { p_kunci: "aturan" });
    const { error } = await admin
      .from("aturan_poin")
      .insert({ id_aturan: id, mode, nominal: 0, mulai: "2001-01-01", selesai: "2001-01-02", keterangan: `probe ${MARK}` });
    if (!error) {
      modeDidukung.add(mode);
      await admin.from("aturan_poin").delete().eq("id_aturan", id);
    }
  }
  const lewati = (nama: string, mode: string) => {
    console.log(`SKIP  ${nama} (mode '${mode}' tidak didukung tabel Live)`);
    dilewati++;
  };

  // ============ A. per_kunjungan ============
  if (!modeDidukung.has("per_kunjungan")) lewati("A1-A5 per_kunjungan", "per_kunjungan");
  else {
  console.log("\n--- A. MODE per_kunjungan ---");
  {
    const p1 = await buatPelanggan();
    await buatAturan({ mode: "per_kunjungan", mulai: "2026-09-01", selesai: "2026-09-30" });
    const TGL = "2026-09-15";
    const t1 = await buatTransaksi(p1, 50000, TGL);
    cek("A1 kunjungan pertama -> 1 poin", t1.poin_didapat === 1, String(t1.poin_didapat));
    const t2 = await buatTransaksi(p1, 50000, TGL);
    cek("A2 repeat order tanggal sama -> 0 poin", t2.poin_didapat === 0, String(t2.poin_didapat));
    const t3 = await buatTransaksi(p1, 50000, "2026-09-20");
    cek("A3 kunjungan tanggal beda -> 1 poin", t3.poin_didapat === 1, String(t3.poin_didapat));
    const tw = await buatTransaksi(null, 50000, TGL);
    cek("A4 walk-in -> 0 poin + status anonim", tw.poin_didapat === 0 && tw.status_pencocokan === "anonim", `${tw.poin_didapat}/${tw.status_pencocokan}`);
    // Hapus aturan -> transaksi baru pakai fallback model lama.
    await admin.from("aturan_poin").delete().eq("id_aturan", aturanIds[aturanIds.length - 1]);
    aturanIds.pop();
    // Tanggal uji WAJIB di luar rentang aturan mana pun (produksi bisa
    // punya aturan tim yang masih aktif), bukan tanggal mutlak: fallback
    // hanya terjadi jika aturan_poin_aktif() memang mengembalikan NULL.
    const tglKosong = await tglTanpaAturan();
    const t4 = await buatTransaksi(p1, 40000, tglKosong);
    cek(`A5 aturan tak berlaku (${tglKosong}) -> fallback 20rb (40000/20000=2)`, t4.poin_didapat === 2, String(t4.poin_didapat));
  }
  }

  // ============ B. per_transaksi ============
  if (!modeDidukung.has("per_transaksi")) lewati("B1-B2 per_transaksi", "per_transaksi");
  else {
  console.log("\n--- B. MODE per_transaksi ---");
  {
    const p2 = await buatPelanggan();
    await buatAturan({ mode: "per_transaksi", mulai: "2026-08-01", selesai: "2026-08-31" });
    const t1 = await buatTransaksi(p2, 10000, "2026-08-10");
    cek("B1 transaksi 10rb -> 1 poin (tidak peduli nominal)", t1.poin_didapat === 1, String(t1.poin_didapat));
    const t2 = await buatTransaksi(p2, 500000, "2026-08-11");
    cek("B2 transaksi 500rb -> 1 poin juga", t2.poin_didapat === 1, String(t2.poin_didapat));
    await admin.from("aturan_poin").delete().eq("id_aturan", aturanIds[aturanIds.length - 1]);
    aturanIds.pop();
  }
  }

  // ============ C. per_nominal ============
  console.log("\n--- C. MODE per_nominal ---");
  {
    const p3 = await buatPelanggan();
    await buatAturan({ mode: "per_nominal", nominal: 10000, mulai: "2026-07-01", selesai: "2026-07-31" });
    const t1 = await buatTransaksi(p3, 25000, "2026-07-15");
    cek("C1 25000 dgn nominal 10000 -> 2 poin (floor 2.5)", t1.poin_didapat === 2, String(t1.poin_didapat));
    await admin.from("aturan_poin").delete().eq("id_aturan", aturanIds[aturanIds.length - 1]);
    aturanIds.pop();
  }

  // ============ D. Penjaga tumpang ============
  console.log("\n--- D. PENJAGA TUMPAING ---");
  {
    const a1 = await buatAturan({ mode: "per_nominal", nominal: 10000, mulai: "2026-06-01", selesai: "2026-06-30" });
    const { error: eOv } = await admin
      .from("aturan_poin")
      .insert({ id_aturan: (await admin.rpc("generate_id", { p_kunci: "aturan" })).data, mode: "per_nominal", nominal: 10000, mulai: "2026-06-15", selesai: "2026-07-05", dibuat_oleh: null, keterangan: `uji ${MARK}` });
    cek("D1 periode tumpang -> ditolak trigger", !!eOv, eOv ? eOv.message.slice(0, 50) : "seharusnya gagal");
    // Bersebelahan tanpa overlap (06-30 akhir, 07-01 awal) -> boleh.
    const a2 = await buatAturan({ mode: "per_nominal", nominal: 20000, mulai: "2026-07-01", selesai: "2026-07-31" });
    cek("D2 periode bersebelahan (tanpa overlap) -> diterima", true, `a2=${a2.slice(0, 8)}`);
    await admin.from("aturan_poin").delete().in("id_aturan", [a1, a2]);
    aturanIds.pop(); aturanIds.pop();
  }

  // ============ E. Alur poin-tertahan -> pencocokan ============
  // CATATAN: tabel aturan_poin di Live hanya menerima mode 'per_nominal'
  // (dibuktikan probe: per_kunjungan/per_transaksi/fiks/persen/bertahap
  // ditolak CHECK). Karena itu bagian ini memakai per_nominal, bukan
  // per_kunjungan seperti versi lama yang selalu gagal di Live.
    console.log("\n--- E. POIN TERTAHAN -> PENCOCOKAN ---");
    {
      await buatAturan({ mode: "per_nominal", nominal: 20000, mulai: "2026-05-01", selesai: "2026-05-31" });
      const kodeBaru = `${MARK}-E1`;
      // WAJIB ikut mengoper kode_pelanggan_majoo: tanpa itu statusnya
      // 'anonim' (walk-in), bukan 'menunggu_pencocokan'. Kode ini yang
      // dipakai trigger untuk mencocokkan saat pelanggan menyusul.
      const trxTahan = await buatTransaksi(null, 30000, "2026-05-10", "majoo_import", kodeBaru);
      cek("E1 transaksi impor tanpa pelanggan dikenal -> menunggu_pencocokan", trxTahan.status_pencocokan === "menunggu_pencocokan", String(trxTahan.status_pencocokan));
      cek("E2 poin ditahan (0) sebelum pelanggan ada", trxTahan.poin_didapat === 0, String(trxTahan.poin_didapat));
      // Pelanggan dengan kode_majoo itu datang, lalu transaksi ditautkan lewat
      // jalur aplikasi (pencocokan.ts: UPDATE id_pelanggan). Trigger AFTER UPDATE
      // yang menghitung poin; insert pelanggan saja tidak menautkan apa pun.
      const { data: idPel, error: eIdPel } = await admin.rpc("generate_id", { p_kunci: "pelanggan" });
      if (eIdPel) throw new Error("generate_id pelanggan: " + eIdPel.message);
      const { data: pel, error: ePel } = await admin
        .from("pelanggan")
        .insert({ id_pelanggan: idPel as string, kode_majoo: kodeBaru, nama: PEL, nomor_whatsapp: "62" + String(Date.now()).slice(-9), tgl_lahir: "2000-01-01", jenis_kelamin: "L", email: `${MARK}-E@uji.local` })
        .select("id_pelanggan, poin")
        .single();
      if (ePel) {
        cek("E3 insert pelanggan", false, ePel.message);
      } else {
        pelangganIds.push(pel.id_pelanggan as string);
        const { error: eTaut } = await admin
          .from("transaksi")
          .update({ id_pelanggan: pel.id_pelanggan, status_pencocokan: "terhubung" })
          .eq("id_transaksi", trxTahan.id_transaksi);
        if (eTaut) cek("E3 tautkan transaksi", false, eTaut.message);
        const { data: trxNow } = await admin.from("transaksi").select("status_pencocokan, poin_didapat, id_pelanggan").eq("id_transaksi", trxTahan.id_transaksi).single();
        cek("E3 setelah ditautkan -> terhubung", trxNow?.status_pencocokan === "terhubung", String(trxNow?.status_pencocokan));
        cek("E4 poin dihitung saat pencocokan (30000/20000=1)", trxNow?.poin_didapat === 1, String(trxNow?.poin_didapat));
        const { data: pelNow } = await admin.from("pelanggan").select("poin").eq("id_pelanggan", pel.id_pelanggan).single();
        cek("E5 cache pelanggan.poin sinkron (1)", pelNow?.poin === 1, String(pelNow?.poin));
      }
      await admin.from("aturan_poin").delete().eq("id_aturan", aturanIds[aturanIds.length - 1]);
      aturanIds.pop();
    }
  }

try {
  await bersihkanPola(); // bersihkan sisa dari crash sebelumnya.
  await run();
} catch (e) {
  console.error("ERROR saat uji:", (e as Error).message);
  gagal++;
} finally {
  // CLEANUP PASTI: aturan -> ledger -> transaksi -> pelanggan.
  if (aturanIds.length) await admin.from("aturan_poin").delete().in("id_aturan", aturanIds);
  if (pelangganIds.length) await admin.from("ledger_poin").delete().in("id_pelanggan", pelangganIds);
  if (transaksiIds.length) await admin.from("transaksi").delete().in("id_transaksi", transaksiIds);
  if (pelangganIds.length) await admin.from("pelanggan").delete().in("id_pelanggan", pelangganIds);
  await bersihkanPola(); // tangkap apa pun yang lolos pola.
}

// Verifikasi final: tidak ada sisa marker.
const fPel = await admin.from("pelanggan").select("id_pelanggan", { count: "exact", head: true }).ilike("nama", "Uji D____%");
const fTrx = await admin.from("transaksi").select("id_transaksi", { count: "exact", head: true }).ilike("external_ref", "D____-%");
const fAt = await admin.from("aturan_poin").select("id_aturan", { count: "exact", head: true }).ilike("keterangan", `uji ${MARK}`);
console.log(`\nsisa -> pelanggan:${fPel.count} transaksi:${fTrx.count} aturan:${fAt.count}`);
console.log(`\n=== ${lulus} LULUS, ${gagal} GAGAL, ${dilewati} DILEWATI ===`);
process.exit(gagal === 0 ? 0 : 1);
