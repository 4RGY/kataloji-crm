"""
Export seluruh data produksi Supabase -> baseline JSON (append-only, tidak pernah overwrite DB).
Tujuan: jalan pulang sebelum rebuild D1. Data produksi = ledger poin + transaksi.
Jangan pernah menulis balik ke Supabase. Ini hanya baca + dump.
"""
import json
import os
import sys
import urllib.request
import urllib.error
from datetime import datetime, timezone
from pathlib import Path

# ---- urutan ekspor: induk dulu, anak belakangan (hormati FK) ----
# rekap_pencatat_transaksi adalah VIEW, tidak diekspor sebagai baris.
ORDER = [
    "profile",
    "settings",
    "menu_kategori",
    "menu",
    "aturan_poin",
    "pelanggan",
    "transaksi",
    "transaksi_item",
    "point_ledger",
    "promo",
    "campaign_kirim",
]

def load_env():
    # parse .env.local manual (bukan source, biar aman di Windows bash)
    env = {}
    p = Path(__file__).resolve().parent.parent / ".env.local"
    if not p.exists():
        return None
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env

def fetch_all(base, key, table):
    """Tarik seluruh baris satu tabel via PostgREST, ikuti pagination Range."""
    rows = []
    offset = 0
    page = 2000
    while True:
        url = f"{base}/rest/v1/{table}?select=*&limit={page}&offset={offset}"
        req = urllib.request.Request(url, headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Accept": "application/json",
            "Prefer": "count=exact",
            "Range-Unit": "items",
            "Range": f"{offset}-{offset+page-1}",
        })
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read().decode("utf-8")
                cr = r.headers.get("content-range") or ""
                data = json.loads(body) if body.strip() else []
                rows.extend(data)
                total = None
                if "/" in cr:
                    total = int(cr.split("/")[-1])
                if total is not None and len(rows) >= total:
                    break
                if not data:
                    break
                offset += page
                if total is None and len(data) < page:
                    break
        except urllib.error.HTTPError as e:
            err = e.read().decode("utf-8", "replace")
            return None, f"HTTP {e.code}: {err}"
    return rows, None

def main():
    env = load_env()
    if env is None:
        print("ENV HILANG: kataloji-crm/.env.local tidak ditemukan.")
        print("Butuh NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.")
        sys.exit(2)
    base = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base or not key:
        print("ENV KURANG: butuh NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY di kataloji-crm/.env.local")
        sys.exit(2)
    print(f"SOURCE : {base}  (Supabase cloud, read-only)")
    print(f"KEY    : {key[:6]}...{key[-4:]}  (service role, [REDACTED] di log)")

    out_dir = Path(__file__).resolve().parent / "supabase_export"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_file = out_dir / f"baseline_{stamp}.json"

    result = {"exported_at_utc": datetime.now(timezone.utc).isoformat(),
              "source": base, "tables": {}}
    problems = []
    grand = 0
    for t in ORDER:
        rows, err = fetch_all(base, key, t)
        if err:
            problems.append(f"{t}: {err}")
            result["tables"][t] = {"status": "ERROR", "error": err}
            print(f"  [ERR ] {t:22s} {err}")
            continue
        n = len(rows) if rows is not None else 0
        grand += n
        result["tables"][t] = {"status": "OK", "count": n, "rows": rows or []}
        print(f"  [OK  ] {t:22s} {n:5d} baris")

    out_file.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nTOTAL baris: {grand}")
    print(f"BACKUP     : {out_file}")
    if problems:
        print("MASALAH:")
        for p in problems:
            print("  -", p)

if __name__ == "__main__":
    main()
