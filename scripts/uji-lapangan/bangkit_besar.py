#!/usr/bin/env python3
"""
Pembangkit data uji skala (CSV dan Parquet) beserta oracle-nya.

Keluaran: uji-data/generated/penjualan_<n>.csv, penjualan_<n>.parquet (untuk ukuran yang diminta),
dan oracle-besar.json. Oracle dihitung dengan numpy/pandas dari larik pembangkit.

Pemakaian: python3 scripts/uji-lapangan/bangkit_besar.py [200000 1000000 3000000] [--parquet 200000 1000000]
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

AKAR = Path(__file__).resolve().parents[2]
KELUAR = AKAR / "uji-data" / "generated"
KELUAR.mkdir(parents=True, exist_ok=True)

args = sys.argv[1:]
if "--parquet" in args:
    i = args.index("--parquet")
    ukuran_csv = [int(a) for a in args[:i]]
    ukuran_parquet = [int(a) for a in args[i + 1:]]
else:
    ukuran_csv = [int(a) for a in args] or [200_000, 1_000_000, 3_000_000]
    ukuran_parquet = [200_000, 1_000_000]

PULAU = np.array(["Jawa", "Sumatera", "Kalimantan", "Sulawesi", "Bali & Nusa Tenggara", "Maluku & Papua"])
KOTA = np.array([f"Kota {i:02d}" for i in range(1, 51)])
PULAU_KOTA = PULAU[np.arange(50) % 6]
HARGA = np.array([12500, 35000, 67500, 125000, 480000, 1250000])
DISKON = np.array([0.0, 0.0, 0.05, 0.1, 0.2])


def nama(n: int) -> str:
    return f"{n // 1000}k" if n < 1_000_000 else f"{n // 1_000_000}jt"


def bangkit(n: int) -> pd.DataFrame:
    rng = np.random.default_rng(20241113 + n)
    hari = rng.integers(0, 1096, n)  # 2022-01-01 s.d. 2024-12-31
    kota = rng.integers(0, 50, n)
    qty = rng.integers(1, 21, n)
    harga = HARGA[rng.integers(0, 6, n)]
    diskon = DISKON[rng.integers(0, 5, n)]
    return pd.DataFrame({
        "id_trx": np.arange(1, n + 1),
        "tanggal": (np.datetime64("2022-01-01") + hari.astype("timedelta64[D]")),
        "kode_produk": np.char.add("P", np.char.zfill(rng.integers(1, 501, n).astype(str), 4)),
        "id_cabang": kota + 1,
        "kota": KOTA[kota],
        "pulau": PULAU_KOTA[kota],
        "qty": qty,
        "harga": harga,
        "diskon": diskon,
        "nilai": np.round(qty * harga * (1 - diskon), 2),
    })


oracle_path = KELUAR / "oracle-besar.json"
oracle = json.loads(oracle_path.read_text()) if oracle_path.exists() else {}
for n in sorted(set(ukuran_csv) | set(ukuran_parquet)):
    t0 = time.time()
    df = bangkit(n)
    kunci = nama(n)
    entri = oracle.get(kunci, {})
    if n in ukuran_csv:
        path = KELUAR / f"penjualan_{kunci}.csv"
        df.to_csv(path, index=False, date_format="%Y-%m-%d", lineterminator="\n")
        entri["csv_byte"] = path.stat().st_size
    if n in ukuran_parquet:
        path = KELUAR / f"penjualan_{kunci}.parquet"
        df.assign(tanggal=df.tanggal.dt.date).to_parquet(path, index=False, compression="snappy")
        entri["parquet_byte"] = path.stat().st_size
    entri.update({
        "baris": n,
        "total_nilai": float(df.nilai.sum()),
        "total_qty": int(df.qty.sum()),
        "tanggal_min": str(df.tanggal.min().date()),
        "tanggal_maks": str(df.tanggal.max().date()),
        "per_pulau": {k: {"nilai": float(v.nilai.sum()), "baris": int(len(v))} for k, v in df.groupby("pulau")},
        "per_tahun": {str(k): float(v) for k, v in df.groupby(df.tanggal.dt.year).nilai.sum().items()},
        "produk_unik": int(df.kode_produk.nunique()),
    })
    oracle[kunci] = entri
    print(f"{kunci}: {n} baris, {time.time() - t0:.1f} s")
oracle_path.write_text(json.dumps(oracle, indent=1))
