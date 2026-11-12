"""Membangkitkan berkas kecil untuk e2e impor Excel, JSON, dan Parquet di bawah CSP produksi.

Isi ketiga berkas sama (4 baris) agar hasil impornya dapat dibandingkan dengan nilai yang sama:
teks, bilangan bulat (termasuk ID di atas 2^53), desimal, tanggal, waktu, boolean, dan sel kosong.
Jalankan: python3 e2e/data/bangkit.py (perlu openpyxl dan pyarrow).
"""
import datetime as dt
import json
from pathlib import Path

import openpyxl
import pyarrow as pa
import pyarrow.parquet as pq

DIR = Path(__file__).resolve().parent

BARIS = [
    ("Medan", 3, 12.5, dt.date(2024, 1, 15), dt.datetime(2024, 1, 15, 14, 30), True, 9171172360065937),
    ("Palu", 7, 0.25, dt.date(2024, 2, 29), dt.datetime(2024, 2, 29, 8, 15), False, 9171172360065931),
    ("Ambon", None, 100.0, dt.date(2024, 12, 31), dt.datetime(2024, 12, 31, 23, 45), True, 1234567890123),
    ("Kupang", 12, -4.75, None, None, None, 42),
]
KOLOM = ["kota", "jumlah", "nilai", "tanggal", "waktu", "aktif", "nik"]


def excel() -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.append(KOLOM)
    for r in BARIS:
        # NIK di atas 2^53 tidak dapat disimpan persis sebagai angka Excel (double), jadi disimpan sebagai teks
        # seperti kebiasaan pengguna Excel; kolom NIK di Excel karenanya bertipe teks.
        ws.append([r[0], r[1], r[2], r[3], r[4], r[5], str(r[6])])
    for row in ws.iter_rows(min_row=2, min_col=4, max_col=4):
        for c in row:
            c.number_format = "yyyy-mm-dd"
    wb.create_sheet("Kosong")
    wb.save(DIR / "impor-kecil.xlsx")


def parquet() -> None:
    tabel = pa.table(
        {
            "kota": pa.array([r[0] for r in BARIS], pa.string()),
            "jumlah": pa.array([r[1] for r in BARIS], pa.int64()),
            "nilai": pa.array([r[2] for r in BARIS], pa.float64()),
            "tanggal": pa.array([r[3] for r in BARIS], pa.date32()),
            "waktu": pa.array([r[4] for r in BARIS], pa.timestamp("ms")),
            "aktif": pa.array([r[5] for r in BARIS], pa.bool_()),
            "nik": pa.array([r[6] for r in BARIS], pa.int64()),
        }
    )
    pq.write_table(tabel, DIR / "impor-kecil.parquet", compression="snappy")


def jsonl() -> None:
    def nilai(v):
        if isinstance(v, dt.datetime):
            return v.strftime("%Y-%m-%dT%H:%M:%S")
        if isinstance(v, dt.date):
            return v.isoformat()
        return v

    # NIK ditulis sebagai string JSON: angka JSON di atas 2^53 tidak dapat dibaca persis oleh JSON.parse.
    data = [{k: (str(v) if k == "nik" else nilai(v)) for k, v in zip(KOLOM, r)} for r in BARIS]
    (DIR / "impor-kecil.json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    excel()
    parquet()
    jsonl()
    print("ok")
