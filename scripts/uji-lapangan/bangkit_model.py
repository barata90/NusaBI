#!/usr/bin/env python3
"""
Pembangkit data model uji lapangan (fakta + dimensi + snowflake) dan oracle-nya.

Oracle agregasi lintas relasi dan measure dihitung dengan pandas dari DataFrame pembangkit
(join manual dan himpunan tanggal eksplisit), tanpa melewati kode NusaBI.

Pemakaian: python3 scripts/uji-lapangan/bangkit_model.py [folder_keluaran]
"""
from __future__ import annotations

import datetime as dt
import json
import random
import sys
from pathlib import Path

import pandas as pd

AKAR = Path(__file__).resolve().parents[2]
KELUAR = Path(sys.argv[1]) if len(sys.argv) > 1 else AKAR / "e2e" / "uji-lapangan" / "data"
KELUAR.mkdir(parents=True, exist_ok=True)
rng = random.Random(20241112)

# ---------------------------------------------------------------------------
# Dimensi
KATEGORI = [
    (1, "Semen & Beton", "Bahan Bangunan"), (2, "Cat", "Bahan Bangunan"), (3, "Keramik", "Bahan Bangunan"),
    (4, "Perkakas", "Peralatan"), (5, "Listrik", "Peralatan"), (6, "Pipa & Sanitasi", "Peralatan"),
]
kategori = pd.DataFrame(KATEGORI, columns=["id_kategori", "kategori", "divisi"])

produk = pd.DataFrame(
    [
        {
            "kode_produk": f"P{i:03d}",
            "nama_produk": f"Produk {i:02d}",
            "id_kategori": (i - 1) % 6 + 1,
            "harga_katalog": rng.choice([12500, 35000, 67500, 125000, 480000, 1250000]),
        }
        for i in range(1, 42)  # P041 tidak pernah terjual
    ]
)

CABANG = [
    (1, "Jakarta Pusat", "Jakarta", "Jawa"), (2, "Bandung", "Bandung", "Jawa"), (3, "Surabaya", "Surabaya", "Jawa"),
    (4, "Medan", "Medan", "Sumatera"), (5, "Palembang", "Palembang", "Sumatera"), (6, "Makassar", "Makassar", "Sulawesi"),
    (7, "Manado", "Manado", "Sulawesi"), (8, "Balikpapan", "Balikpapan", "Kalimantan"), (9, "Pontianak", "Pontianak", "Kalimantan"),
]
cabang = pd.DataFrame(CABANG, columns=["id_cabang", "cabang", "kota", "pulau"])  # cabang 9 tanpa transaksi

# ---------------------------------------------------------------------------
# Fakta
AWAL, AKHIR = dt.date(2023, 1, 1), dt.date(2024, 12, 31)
harga_katalog = dict(zip(produk.kode_produk, produk.harga_katalog))
baris = []
i = 0
while len(baris) < 2500:
    tgl = AWAL + dt.timedelta(days=rng.randrange((AKHIR - AWAL).days + 1))
    if tgl.year == 2023 and tgl.month == 3:
        continue  # Maret 2023 sengaja tanpa transaksi
    i += 1
    kode = f"P{rng.randint(1, 40):03d}"
    urut = len(baris)
    if urut % 400 == 7:
        kode = "P999"  # kunci yatim (tidak ada di dimensi)
    elif urut % 600 == 11:
        kode = None  # kunci kosong
    cab = rng.choices(range(1, 9), weights=[9, 6, 7, 5, 3, 4, 2, 3])[0]
    qty = rng.randint(1, 20)
    if rng.random() < 0.04:
        qty = -rng.randint(1, 5)  # retur
    harga = round(harga_katalog.get(kode, 50000) * rng.uniform(0.9, 1.1), -2)
    diskon = rng.choice([None, 0.0, 0.0, 0.05, 0.1, 0.2, 0.25])
    nilai = round(qty * harga * (1 - (diskon or 0.0)), 2)
    kirim = tgl + dt.timedelta(days=rng.randint(0, 6))
    baris.append({"id_trx": i, "tanggal": tgl, "tanggal_kirim": kirim, "kode_produk": kode, "id_cabang": cab, "qty": qty, "harga": harga, "diskon": diskon, "nilai": nilai})
trx = pd.DataFrame(baris)


def tulis(df: pd.DataFrame, nama: str) -> None:
    df.to_csv(KELUAR / nama, index=False, lineterminator="\n")


tulis(trx, "m_transaksi.csv")
tulis(produk, "m_produk.csv")
tulis(kategori, "m_kategori.csv")
tulis(cabang, "m_cabang.csv")

# ---------------------------------------------------------------------------
# Oracle: join manual (left join dari fakta), kalender tahun penuh 2023-2024
kal = pd.DataFrame({"Tanggal": pd.date_range("2023-01-01", "2024-12-31", freq="D")})
kal["Tahun"] = kal.Tanggal.dt.year
kal["Bulan"] = kal.Tanggal.dt.month
KAL_MIN, KAL_MAKS = kal.Tanggal.min(), kal.Tanggal.max()

f = trx.merge(produk, on="kode_produk", how="left").merge(kategori, on="id_kategori", how="left").merge(cabang, on="id_cabang", how="left")
f["tanggal"] = pd.to_datetime(f["tanggal"])
f["tanggal_kirim"] = pd.to_datetime(f["tanggal_kirim"])


def bul(x):
    return None if x is None or pd.isna(x) else round(float(x), 6)


def jumlah(df: pd.DataFrame, kolom: str = "nilai"):
    return None if len(df) == 0 else float(df[kolom].sum())


def bagi(a, b):
    return None if a is None or b is None or b == 0 else a / b


def dalam(df: pd.DataFrame, awal, akhir, kolom: str = "tanggal") -> pd.DataFrame:
    """Baris fakta yang tanggalnya berada di [awal, akhir] dan ada di kalender."""
    awal, akhir = max(awal, KAL_MIN), min(akhir, KAL_MAKS)
    if awal > akhir:
        return df.iloc[0:0]
    return df[(df[kolom] >= awal) & (df[kolom] <= akhir)]


def akhir_bulan(t: pd.Timestamp) -> pd.Timestamp:
    return t + pd.offsets.MonthEnd(0)


AMBANG_TINGGI, AMBANG_SEDANG = 500_000_000, 100_000_000


def ukur(basis: pd.DataFrame, awal: pd.Timestamp | None, akhir: pd.Timestamp | None, semua: pd.DataFrame, terpilih: pd.DataFrame, kosong_kalender: bool = False) -> dict:
    """
    Menghitung semua measure untuk satu sel.
    basis    : fakta yang lolos filter non-tanggal sel ini (kategori, pulau, slicer).
    awal/akhir: rentang tanggal kalender sel (None = seluruh kalender).
    semua    : seluruh fakta (untuk ALL).
    terpilih : fakta yang lolos filter tingkat laporan saja (untuk ALLSELECTED).
    kosong_kalender: sel baris "(Kosong)" kalender (hanya berisi fakta tanpa pasangan tanggal).
    """
    a = KAL_MIN if awal is None else awal
    z = KAL_MAKS if akhir is None else akhir
    sel = basis.iloc[0:0] if kosong_kalender else dalam(basis, a, z)
    total = jumlah(sel)
    n = len(sel)
    out: dict = {}
    out["Total Nilai"] = total
    out["Rata-rata Nilai"] = None if n == 0 else float(sel.nilai.mean())
    out["Jumlah Transaksi"] = None if n == 0 else n
    out["Produk Terjual"] = None if n == 0 else int(sel.kode_produk.nunique(dropna=False))
    out["Nilai per Unit"] = bagi(total, None if n == 0 else float(sel.qty.sum()))
    out["Porsi dari Semua"] = bagi(total, jumlah(semua))
    out["Porsi Total Visual"] = bagi(total, jumlah(terpilih))
    out["Nilai Retur"] = jumlah(sel[sel.qty < 0])
    out["Nilai Diskon Besar"] = jumlah(sel[sel.diskon >= 0.2])
    out["Nilai Divisi Peralatan"] = jumlah(sel[sel.divisi == "Peralatan"])
    out["Nilai per Cabang Aktif"] = bagi(total, None if n == 0 else int(sel.id_cabang.nunique()))
    out["Kelas Nilai"] = "Tinggi" if (total or 0) >= AMBANG_TINGGI else "Sedang" if (total or 0) >= AMBANG_SEDANG else "Rendah"
    if kosong_kalender:
        # Hanya measure tanggal kirim yang bisa bernilai di baris (Kosong) kalender.
        tanpa = basis[(basis.tanggal_kirim < KAL_MIN) | (basis.tanggal_kirim > KAL_MAKS)]
        out["Nilai menurut Tgl Kirim"] = jumlah(tanpa)
        for k in ["Nilai Kumulatif", "Nilai YTD", "Nilai MTD", "Nilai Tahun Lalu", "YoY %", "MoM %", "Rata-rata 3 Bulan", "Rata-rata Bulanan"]:
            out[k] = None
        return out
    # Tanggal kirim: baris total (tanpa filter tanggal) ikut memuat kiriman di luar kalender.
    out["Nilai menurut Tgl Kirim"] = jumlah(basis) if awal is None else jumlah(dalam(basis, a, z, "tanggal_kirim"))
    out["Nilai Kumulatif"] = jumlah(dalam(basis, KAL_MIN, z))
    out["Nilai YTD"] = jumlah(dalam(basis, pd.Timestamp(z.year, 1, 1), z))
    out["Nilai MTD"] = jumlah(dalam(basis, pd.Timestamp(z.year, z.month, 1), z))
    # Sel selalu berupa bulan penuh, tahun penuh, atau seluruh kalender.
    ly = jumlah(dalam(basis, a - pd.DateOffset(years=1), z - pd.DateOffset(years=1)))
    out["Nilai Tahun Lalu"] = ly
    out["YoY %"] = None if total is None else bagi(total - (ly or 0), ly)
    pa = a - pd.DateOffset(months=1)
    pz = akhir_bulan(z - pd.DateOffset(months=1))
    prev = jumlah(dalam(basis, pa, pz))
    out["MoM %"] = None if total is None else bagi(total - (prev or 0), prev)
    w_awal = (akhir_bulan(z) - pd.DateOffset(months=3)) + pd.offsets.MonthEnd(0) + pd.Timedelta(days=1)
    w_akhir = akhir_bulan(z)
    w_a, w_z = max(w_awal, KAL_MIN), min(w_akhir, KAL_MAKS)
    bulan_jendela = (w_z.year - w_a.year) * 12 + (w_z.month - w_a.month) + 1
    out["Rata-rata 3 Bulan"] = bagi(jumlah(dalam(basis, w_a, w_z)), bulan_jendela)
    per_bulan = sel.groupby([sel.tanggal.dt.year, sel.tanggal.dt.month]).nilai.sum()
    out["Rata-rata Bulanan"] = None if len(per_bulan) == 0 else float(per_bulan.mean())
    return out


def bersih(d: dict) -> dict:
    return {k: (v if isinstance(v, str) else bul(v)) for k, v in d.items()}


def matriks_tanggal(basis: pd.DataFrame, semua: pd.DataFrame, terpilih: pd.DataFrame) -> dict:
    """Baris Tahun > Bulan dengan subtotal tahun dan total; kunci "2023", "2023|4", "Total", "(Kosong)"."""
    out = {}
    for tahun in (2023, 2024):
        out[str(tahun)] = bersih(ukur(basis, pd.Timestamp(tahun, 1, 1), pd.Timestamp(tahun, 12, 31), semua, terpilih))
        for b in range(1, 13):
            a = pd.Timestamp(tahun, b, 1)
            out[f"{tahun}|{b}"] = bersih(ukur(basis, a, akhir_bulan(a), semua, terpilih))
    out["(Kosong)"] = bersih(ukur(basis, None, None, semua, terpilih, kosong_kalender=True))
    out["Total"] = bersih(ukur(basis, None, None, semua, terpilih))
    return out


def per_dimensi(basis: pd.DataFrame, kolom: str, semua: pd.DataFrame, terpilih: pd.DataFrame) -> dict:
    out = {}
    for nilai_kunci, grup in basis.groupby(kolom, dropna=False):
        kunci = "(Kosong)" if pd.isna(nilai_kunci) else str(nilai_kunci)
        out[kunci] = bersih(ukur(grup, None, None, semua, terpilih))
    out["Total"] = bersih(ukur(basis, None, None, semua, terpilih))
    if kolom == "divisi":
        # CALCULATE(..., Kategori[divisi] = "Peralatan") menimpa filter baris pada kolom yang sama (DAX):
        # setiap baris divisi menampilkan nilai divisi Peralatan dari konteks luarnya.
        for kunci in out:
            out[kunci]["Nilai Divisi Peralatan"] = out["Total"]["Nilai Divisi Peralatan"]
    return out


def konteks(nama: str, basis: pd.DataFrame, terpilih: pd.DataFrame | None = None) -> dict:
    terpilih = basis if terpilih is None else terpilih
    return {
        "nama": nama,
        "tanggal": matriks_tanggal(basis, f, terpilih),
        "kategori": per_dimensi(basis, "kategori", f, terpilih),
        "divisi": per_dimensi(basis, "divisi", f, terpilih),
        "pulau": per_dimensi(basis, "pulau", f, terpilih),
        "cabang": per_dimensi(basis, "cabang", f, terpilih),
    }


oracle = {
    "ambang": {"tinggi": AMBANG_TINGGI, "sedang": AMBANG_SEDANG},
    "baris": {"transaksi": len(trx), "produk": len(produk), "kategori": len(kategori), "cabang": len(cabang), "kalender": len(kal)},
    "yatim": {
        "kode_tidak_ada": int((trx.kode_produk == "P999").sum()),
        "kode_kosong": int(trx.kode_produk.isna().sum()),
        "kirim_di_luar_kalender": int((f.tanggal_kirim > KAL_MAKS).sum()),
    },
    "konteks": {
        "semua": konteks("tanpa filter", f),
        "pulau_jawa": konteks("slicer pulau = Jawa", f[f.pulau == "Jawa"]),
        "tahun_2024": konteks("slicer Tahun = 2024", f[f.tanggal.dt.year == 2024]),
        "kategori_cat": konteks("kategori = Cat", f[f.kategori == "Cat"]),
        "jawa_cat": konteks("pulau = Jawa dan kategori = Cat", f[(f.pulau == "Jawa") & (f.kategori == "Cat")]),
        "jawa_2024": konteks("pulau = Jawa dan Tahun = 2024", f[(f.pulau == "Jawa") & (f.tanggal.dt.year == 2024)]),
        "divisi_peralatan": konteks("divisi = Peralatan", f[f.divisi == "Peralatan"]),
    },
}

# ---------------------------------------------------------------------------
# Area B: kunci bermasalah
dup = pd.concat([produk.head(10), produk.iloc[[4]].assign(nama_produk="Produk 05 (ganda)")], ignore_index=True)
tulis(dup, "b_produk_duplikat.csv")

kotor = trx.head(300).copy()
kotor["kode_produk"] = kotor["kode_produk"].fillna("")
peta = {"P001": "p001", "P002": " P002", "P003": "P003 "}
kotor["kode_produk"] = kotor["kode_produk"].map(lambda k: peta.get(k, k))
tulis(kotor, "b_transaksi_kunci_kotor.csv")
oracle["kunci_kotor"] = {
    "baris": len(kotor),
    "varian": {v: int((kotor.kode_produk == v).sum()) for v in peta.values()},
    "yatim_bila_peka": int(kotor.kode_produk.isin(list(peta.values()) + ["P999"]).sum()),
    "nilai_p001_p002_p003": float(trx.head(300)[trx.head(300).kode_produk.isin(["P001", "P002", "P003"])].nilai.sum()),
}

# Kunci bertipe berbeda: fakta teks "00123" vs dimensi angka 123
kode_angka = [7, 45, 123, 880, 1500]
dim_angka = pd.DataFrame({"kode": kode_angka, "nama": [f"Barang {k}" for k in kode_angka]})
fakta_teks = pd.DataFrame({"kode": [f"{rng.choice(kode_angka):05d}" for _ in range(60)], "qty": [rng.randint(1, 9) for _ in range(60)]})
tulis(dim_angka, "b_barang_kode_angka.csv")
fakta_teks.to_csv(KELUAR / "b_stok_kode_teks.csv", index=False, lineterminator="\n", quoting=1)
oracle["kunci_tipe"] = {"qty_per_kode": {str(int(k)): int(v) for k, v in fakta_teks.assign(k=fakta_teks.kode.astype(int)).groupby("k").qty.sum().items()}}

# Deteksi otomatis yang berpotensi salah tebak: kolom bernama sama ("nama") tetapi bukan kunci
auto_produk = pd.DataFrame({"id": range(1, 9), "nama": [f"Barang {c}" for c in "ABCDEFGH"], "harga": [1000 * k for k in range(1, 9)]})
pelanggan = ["Andi", "Budi", "Citra", "Dewi", "Eko"]
auto_jual = pd.DataFrame({"id": range(1, 41), "id_produk": [rng.randint(1, 8) for _ in range(40)], "nama": [rng.choice(pelanggan) for _ in range(40)], "qty": [rng.randint(1, 5) for _ in range(40)]})
tulis(auto_produk, "b_auto_produk.csv")
tulis(auto_jual, "b_auto_penjualan.csv")
oracle["auto"] = {"relasi_benar": "b_auto_penjualan[id_produk] -> b_auto_produk[id]", "qty_per_produk": {str(k): int(v) for k, v in auto_jual.merge(auto_produk, left_on="id_produk", right_on="id").groupby("nama_y").qty.sum().items()}}

# ---------------------------------------------------------------------------
# Area E: berkas pengganti untuk "Ganti file sumber" dan pencocokan ulang
baru = trx.sample(frac=0.6, random_state=7).sort_values("id_trx")
tulis(baru, "e_transaksi_baru.csv")
tulis(trx.drop(columns=["diskon"]), "e_transaksi_tanpa_diskon.csv")
berubah = trx.copy()
berubah["qty"] = berubah["qty"].map(lambda q: f"{q} pcs")
tulis(berubah, "e_transaksi_qty_teks.csv")
fb = baru.merge(produk, on="kode_produk", how="left").merge(kategori, on="id_kategori", how="left")
oracle["ganti_sumber"] = {
    "baru": {"baris": len(baru), "total_nilai": float(baru.nilai.sum()), "per_kategori": {("(Kosong)" if pd.isna(k) else k): round(float(v), 2) for k, v in fb.groupby("kategori", dropna=False).nilai.sum().items()}},
    "tanpa_diskon": {"baris": len(trx), "total_nilai": float(trx.nilai.sum())},
}

(KELUAR / "oracle-model.json").write_text(json.dumps(oracle, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"Data model ditulis ke {KELUAR}; total nilai = {trx.nilai.sum():,.2f}; baris = {len(trx)}")
