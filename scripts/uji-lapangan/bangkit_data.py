#!/usr/bin/env python3
"""
Pembangkit berkas uji lapangan berukuran kecil beserta oracle (nilai pembanding).

Oracle dihitung langsung dari daftar nilai yang dibangkitkan di sini (Python murni),
tanpa melewati kode NusaBI dan tanpa membaca ulang berkas yang ditulis.

Pemakaian: python3 scripts/uji-lapangan/bangkit_data.py [folder_keluaran]
Bawaan folder keluaran: e2e/uji-lapangan/data
"""
from __future__ import annotations

import datetime as dt
import json
import math
import random
import re
import sys
import zipfile
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font

AKAR = Path(__file__).resolve().parents[2]
KELUAR = Path(sys.argv[1]) if len(sys.argv) > 1 else AKAR / "e2e" / "uji-lapangan" / "data"
KELUAR.mkdir(parents=True, exist_ok=True)

rng = random.Random(20241111)
oracle: dict = {"impor": {}, "excel": {}}

BULAN_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"]


def angka_id(nilai: float, desimal: int = 2, ribuan: bool = True) -> str:
    """Format angka Indonesia: titik sebagai pemisah ribuan, koma sebagai desimal."""
    teks = f"{abs(nilai):,.{desimal}f}" if ribuan else f"{abs(nilai):.{desimal}f}"
    teks = teks.replace(",", "#").replace(".", ",").replace("#", ".")
    return ("-" if nilai < 0 else "") + teks


def kutip(sel: str, pemisah: str) -> str:
    """Kutip sel CSV bila memuat pemisah, kutip, atau baris baru (RFC 4180)."""
    if sel is None:
        return ""
    if pemisah in sel or '"' in sel or "\n" in sel or "\r" in sel:
        return '"' + sel.replace('"', '""') + '"'
    return sel


def tulis_csv(nama: str, header: list[str], baris: list[list], pemisah: str, akhir: str = "\n", bom: bool = False,
              encoding: str = "utf-8", ekor: str = "") -> None:
    teks = akhir.join(pemisah.join(kutip(s, pemisah) for s in r) for r in [header, *baris]) + akhir + ekor
    data = teks.encode(encoding)
    if bom:
        data = b"\xef\xbb\xbf" + data
    (KELUAR / nama).write_bytes(data)


def ringkas_angka(nilai: list) -> dict:
    isi = [v for v in nilai if v is not None]
    return {
        "tipe": "angka",
        "kosong": len(nilai) - len(isi),
        "jumlah": round(math.fsum(isi), 6),
        "min": min(isi) if isi else None,
        "maks": max(isi) if isi else None,
    }


def ringkas_tanggal(nilai: list) -> dict:
    isi = [v for v in nilai if v is not None]
    return {
        "tipe": "tanggal",
        "kosong": len(nilai) - len(isi),
        "min": min(isi).isoformat() if isi else None,
        "maks": max(isi).isoformat() if isi else None,
    }


def ringkas_teks(nilai: list, contoh: int = 5) -> dict:
    isi = [v for v in nilai if v not in (None, "")]
    return {
        "tipe": "teks",
        "kosong": len(nilai) - len(isi),
        "unik": len(set(isi)),
        "contoh": nilai[:contoh],
        "panjang_total": sum(len(v) for v in isi),
    }


def tanggal_acak(awal: dt.date, akhir: dt.date) -> dt.date:
    return awal + dt.timedelta(days=rng.randrange((akhir - awal).days + 1))


PELANGGAN = [
    'PT Maju Jaya', 'CV Sumber Rejeki', 'Toko "Berkah" Abadi', "UD Tani Makmur", 'Koperasi "Sejahtera"; Cab. Bogor',
    "Warung Bu Sri, Pasar Baru", "PT Sinar Mas Tbk.", "Apotek K-24", "Ibu Ani (grosir)", "Bengkel 'Mandiri' Motor",
]
CATATAN = ["", "", "kirim pagi; hubungi dulu", "lunas", 'diskon "khusus" akhir tahun', "retur sebagian, 2 dus", "titip di pos satpam;\nbel dua kali"]


# ---------------------------------------------------------------------------
# A1. CSV gaya Indonesia: titik koma, desimal koma, ribuan titik, BOM, CRLF, kutip bersarang
def a1() -> None:
    n = 300
    kol = {k: [] for k in ["faktur", "tanggal", "kode", "pelanggan", "catatan", "qty", "harga", "diskon", "total"]}
    baris = []
    for i in range(n):
        tgl = tanggal_acak(dt.date(2023, 1, 1), dt.date(2024, 12, 31))
        kode = f"{rng.choice([7, 45, 123, 880, 1500, 20011]):05d}"
        qty = rng.randint(1, 240)
        # Sebagian harga bulat ribuan ("12.500") tanpa bagian desimal, sebagian berdesimal.
        harga = float(rng.choice([950, 1500, 12500, 99900, 1234567])) + (rng.choice([0, 0, 0.5, 0.75]))
        diskon = rng.choice([None, 0.0, 2.5, 5.0, 12.5])
        total = round(qty * harga * (1 - (diskon or 0) / 100), 2)
        pelanggan = rng.choice(PELANGGAN)
        catatan = rng.choice(CATATAN)
        kol["faktur"].append(f"INV/{tgl.year}/{i + 1:04d}")
        kol["tanggal"].append(tgl)
        kol["kode"].append(kode)
        kol["pelanggan"].append(pelanggan)
        kol["catatan"].append(catatan)
        kol["qty"].append(qty)
        kol["harga"].append(harga)
        kol["diskon"].append(diskon)
        kol["total"].append(total)
        baris.append([
            kol["faktur"][-1], tgl.strftime("%d/%m/%Y"), kode, pelanggan, catatan, str(qty),
            angka_id(harga, 2) if harga % 1 else angka_id(harga, 0),
            "" if diskon is None else angka_id(diskon, 1, False),
            angka_id(total, 2),
        ])
    header = ["No. Faktur", "Tanggal", "Kode Produk", "Nama Pelanggan", "Catatan", "Qty", "Harga (Rp)", "Diskon %", "Total Bayar"]
    tulis_csv("a1_penjualan_titikkoma.csv", header, baris, ";", akhir="\r\n", bom=True, ekor="\r\n\r\n\r\n")
    oracle["impor"]["a1_penjualan_titikkoma.csv"] = {
        "baris": n,
        "kolom": {
            "No. Faktur": ringkas_teks(kol["faktur"]),
            "Tanggal": ringkas_tanggal(kol["tanggal"]),
            "Kode Produk": ringkas_teks(kol["kode"]),
            "Nama Pelanggan": ringkas_teks(kol["pelanggan"]),
            "Catatan": ringkas_teks(kol["catatan"]),
            "Qty": ringkas_angka(kol["qty"]),
            "Harga (Rp)": ringkas_angka(kol["harga"]),
            "Diskon %": ringkas_angka(kol["diskon"]),
            "Total Bayar": ringkas_angka(kol["total"]),
        },
    }


# ---------------------------------------------------------------------------
# A2. CSV koma, desimal titik, LF, tanggal ISO, teks berkoma
def a2() -> None:
    n = 300
    kol = {k: [] for k in ["id", "tanggal", "pelanggan", "kota", "qty", "harga", "total"]}
    baris = []
    for i in range(n):
        tgl = tanggal_acak(dt.date(2023, 1, 1), dt.date(2024, 12, 31))
        qty = rng.randint(1, 50)
        harga = round(rng.uniform(1000, 250000), 2)
        total = round(qty * harga, 2)
        pelanggan = rng.choice(PELANGGAN)
        kota = rng.choice(["Jakarta", "Surabaya", "Medan", "Makassar", "Bandung, Jawa Barat", ""])
        for k, v in zip(kol, [i + 1, tgl, pelanggan, kota, qty, harga, total]):
            kol[k].append(v)
        baris.append([str(i + 1), tgl.isoformat(), pelanggan, kota, str(qty), f"{harga:.2f}", f"{total:.2f}"])
    tulis_csv("a2_penjualan_koma.csv", ["id", "tanggal", "pelanggan", "kota", "qty", "harga", "total"], baris, ",")
    oracle["impor"]["a2_penjualan_koma.csv"] = {
        "baris": n,
        "kolom": {
            "id": ringkas_angka(kol["id"]),
            "tanggal": ringkas_tanggal(kol["tanggal"]),
            "pelanggan": ringkas_teks(kol["pelanggan"]),
            "kota": ringkas_teks(kol["kota"]),
            "qty": ringkas_angka(kol["qty"]),
            "harga": ringkas_angka(kol["harga"]),
            "total": ringkas_angka(kol["total"]),
        },
    }


# ---------------------------------------------------------------------------
# A3. Windows-1252 (karakter beraksen dan tanda kutip keriting yang tidak ada di Latin-1)
def a3() -> None:
    nama = ["Café Señor", "Müller & Söhne", "Toko “Maju”", "Crème Brûlée – Dessert", "Harga €uro", "Pâtisserie Ångström", "Niño’s Kitchen"]
    n = 60
    kol_nama, kol_nilai = [], []
    baris = []
    for i in range(n):
        nm = nama[i % len(nama)]
        nilai = round(rng.uniform(10, 9999), 2)
        kol_nama.append(nm)
        kol_nilai.append(nilai)
        baris.append([str(i + 1), nm, angka_id(nilai, 2)])
    tulis_csv("a3_win1252.csv", ["id", "nama", "nilai"], baris, ";", akhir="\r\n", encoding="cp1252")
    oracle["impor"]["a3_win1252.csv"] = {
        "baris": n,
        "kolom": {"id": ringkas_angka(list(range(1, n + 1))), "nama": ringkas_teks(kol_nama, 7), "nilai": ringkas_angka(kol_nilai)},
    }


# ---------------------------------------------------------------------------
# A4. Angka dan tanggal kotor dalam satu berkas
def a4() -> None:
    n = 120
    k = {x: [] for x in ["rp", "persen", "saldo", "stok", "slash", "strip", "iso", "panjang", "serial", "kode", "idp", "campur", "nilai1", "nilai2", "tanpa"]}
    baris = []
    for i in range(n):
        rp = rng.randint(1, 9_999_999)
        persen = rng.choice([0.5, 2.5, 12.5, 33.3, 100.0])
        saldo = rng.choice([-1500, -250000, 2300, 1250000, 75])
        stok = rng.choice([None, None, None, 0, 5, 120, 4500])
        kosong_teks = rng.choice(["-", "N/A", "NULL"])
        tgl = tanggal_acak(dt.date(2023, 1, 1), dt.date(2024, 12, 31))
        serial = (tgl - dt.date(1899, 12, 30)).days
        kode = f"{rng.choice([1, 23, 123, 4567]):05d}"
        idp = 100000000000000000 + rng.randrange(10**17) * 7 % (8 * 10**17)
        campur_angka = rng.randint(1, 500)
        campur = None if i % 10 == 9 else campur_angka
        n1 = rng.randint(1, 1000)
        n2 = rng.randint(1, 1000)
        tanpa = rng.randint(1, 9)
        for key, v in zip(k, [rp, persen, saldo, stok, tgl, tgl, tgl, tgl, tgl, kode, idp, campur, n1, n2, tanpa]):
            k[key].append(v)
        baris.append([
            "Rp " + angka_id(rp, 0),
            angka_id(persen, 1, False) + "%",
            f"({angka_id(abs(saldo), 0)})" if saldo < 0 else angka_id(saldo, 0),
            kosong_teks if stok is None else str(stok),
            tgl.strftime("%d/%m/%Y"),
            tgl.strftime("%d-%m-%Y"),
            tgl.isoformat(),
            f"{tgl.day} {BULAN_ID[tgl.month - 1]} {tgl.year}",
            str(serial),
            kode,
            str(idp),
            "tidak ada" if campur is None else str(campur),
            str(n1),
            str(n2),
            str(tanpa),
        ])
    header = ["Nilai Rp", "Persen", "Saldo", "Stok", "Tgl Slash", "Tgl Strip", "Tgl ISO", "Tgl Panjang", "Tgl Serial", "Kode", "ID Panjang", "Campur", "Nilai", "Nilai", ""]
    tulis_csv("a4_kotor.csv", header, baris, ";")
    oracle["impor"]["a4_kotor.csv"] = {
        "baris": n,
        "kolom": {
            "Nilai Rp": ringkas_angka(k["rp"]),
            "Persen": ringkas_angka(k["persen"]),
            "Saldo": ringkas_angka(k["saldo"]),
            "Stok": ringkas_angka(k["stok"]),
            "Tgl Slash": ringkas_tanggal(k["slash"]),
            "Tgl Strip": ringkas_tanggal(k["strip"]),
            "Tgl ISO": ringkas_tanggal(k["iso"]),
            "Tgl Panjang": ringkas_tanggal(k["panjang"]),
            "Tgl Serial": ringkas_tanggal(k["serial"]),
            "Kode": ringkas_teks(k["kode"]),
            "ID Panjang": ringkas_teks([str(v) for v in k["idp"]]),
            "Campur": ringkas_angka(k["campur"]),
            "Nilai#1": ringkas_angka(k["nilai1"]),
            "Nilai#2": ringkas_angka(k["nilai2"]),
            "(tanpa nama)": ringkas_angka(k["tanpa"]),
        },
        "mentah": {"Saldo": [r[2] for r in baris[:8]], "Stok": [r[3] for r in baris[:8]]},
    }


# ---------------------------------------------------------------------------
# A5. Tanggal dd/mm/yyyy yang ambigu
def a5() -> None:
    # (a) semua hari <= 12: hanya bermakna benar bila dibaca dd/mm
    n = 144
    tgl = [dt.date(2024, 1 + (i % 12), 1 + (i // 12)) for i in range(n)]
    nilai = [rng.randint(1, 1000) for _ in range(n)]
    tulis_csv("a5_tanggal_semua_ambigu.csv", ["tanggal", "nilai"], [[t.strftime("%d/%m/%Y"), str(v)] for t, v in zip(tgl, nilai)], ";")
    per_bulan = {}
    for t, v in zip(tgl, nilai):
        per_bulan[t.month] = per_bulan.get(t.month, 0) + v
    oracle["impor"]["a5_tanggal_semua_ambigu.csv"] = {
        "baris": n,
        "kolom": {"tanggal": ringkas_tanggal(tgl), "nilai": ringkas_angka(nilai)},
        "nilai_per_bulan": per_bulan,
    }
    # (b) 250 baris pertama ambigu, hari > 12 baru muncul di akhir; plus kolom gaya AS (mm/dd/yyyy)
    n = 300
    dmy = [dt.date(2024, rng.randint(1, 12), rng.randint(1, 12)) for _ in range(250)] + [dt.date(2024, rng.randint(1, 12), rng.randint(13, 28)) for _ in range(50)]
    mdy = [dt.date(2024, rng.randint(1, 12), rng.randint(13, 28)) for _ in range(n)]
    tulis_csv(
        "a5_tanggal_ambigu_akhir.csv", ["tgl_dmy", "tgl_mdy", "nilai"],
        [[a.strftime("%d/%m/%Y"), b.strftime("%m/%d/%Y"), str(i)] for i, (a, b) in enumerate(zip(dmy, mdy))], ",",
    )
    oracle["impor"]["a5_tanggal_ambigu_akhir.csv"] = {
        "baris": n,
        "kolom": {"tgl_dmy": ringkas_tanggal(dmy), "tgl_mdy": ringkas_tanggal(mdy), "nilai": ringkas_angka(list(range(n)))},
    }


# ---------------------------------------------------------------------------
# A6. ID panjang dan kode dengan nol di depan
def a6() -> None:
    n = 100
    nik, rek, resi, kode, nilai = [], [], [], [], []
    for i in range(n):
        # NIK 16 digit; awalan 91-94 (Papua) melampaui 2^53 = 9007199254740992
        awal = rng.choice([3174, 3578, 1271, 9171, 9271, 9471])
        nik.append(f"{awal}{rng.randrange(10**12):012d}")
        rek.append(f"{rng.randrange(10**17, 9 * 10**17)}")  # 18 digit
        resi.append(f"{rng.randrange(10**19, 9 * 10**19)}")  # 20 digit
        kode.append(f"{rng.choice([1, 23, 123, 4567, 89012]):06d}")
        nilai.append(rng.randint(1, 1000))
    # Pasangan yang hanya berbeda pada digit terakhir: tertukar bila presisi hilang.
    nik[1] = str(int(nik[0][:15] + "0") + 1) if nik[0][-1] == "0" else nik[0][:15] + ("1" if nik[0][-1] != "1" else "2")
    rek[1] = rek[0][:17] + ("1" if rek[0][-1] != "1" else "2")
    tulis_csv("a6_id_panjang.csv", ["nik", "no_rekening", "no_resi", "kode", "nilai"],
              [[a, b, c, d, str(e)] for a, b, c, d, e in zip(nik, rek, resi, kode, nilai)], ",")
    oracle["impor"]["a6_id_panjang.csv"] = {
        "baris": n,
        "kolom": {
            "nik": ringkas_teks(nik), "no_rekening": ringkas_teks(rek), "no_resi": ringkas_teks(resi),
            "kode": ringkas_teks(kode), "nilai": ringkas_angka(nilai),
        },
        "nik_di_atas_2p53": sum(1 for v in nik if int(v) > 2**53),
    }


# ---------------------------------------------------------------------------
# A7. Titik sebagai pemisah ribuan TANPA bagian desimal ("12.500" = dua belas ribu lima ratus)
def a7() -> None:
    n = 80
    harga, stok, omzet = [], [], []
    baris = []
    for i in range(n):
        h = rng.choice([950, 1500, 12500, 67500, 125000, 999900])  # semua di bawah satu juta
        s = rng.choice([75, 120, 1200, 4500, 10250])
        o = h * rng.randint(1, 400)  # sebagian besar di atas satu juta: dua titik
        harga.append(h)
        stok.append(s)
        omzet.append(o)
        baris.append([f"B{i + 1:03d}", angka_id(h, 0), angka_id(s, 0), angka_id(o, 0)])
    tulis_csv("a7_ribuan_tanpa_desimal.csv", ["kode", "harga", "stok", "omzet"], baris, ";")
    oracle["impor"]["a7_ribuan_tanpa_desimal.csv"] = {
        "baris": n,
        "kolom": {"kode": ringkas_teks([r[0] for r in baris]), "harga": ringkas_angka(harga), "stok": ringkas_angka(stok), "omzet": ringkas_angka(omzet)},
        "mentah": {"harga": [r[1] for r in baris[:6]], "stok": [r[2] for r in baris[:6]]},
    }


# ---------------------------------------------------------------------------
# A8. CSV hasil "Save As" dari Excel: judul di atas header, pemisah berlebih di akhir baris, baris total;
#     dan CSV tanpa baris header
def a8() -> None:
    n = 40
    qty, nilai = [], []
    baris_teks = ["LAPORAN STOK GUDANG;;;;", "Per 31 Desember 2024;;;;", ";;;;", "Kode;Nama Barang;Qty;Nilai;"]
    for i in range(n):
        q = rng.randint(1, 900)
        v = q * rng.choice([1500, 12500, 99000])
        qty.append(q)
        nilai.append(v)
        baris_teks.append(f"{i + 1:04d};Barang {i + 1};{q};{v};")
    baris_teks.append(f"TOTAL;;{sum(qty)};{sum(nilai)};")
    (KELUAR / "a8_ekspor_excel.csv").write_bytes(("\r\n".join(baris_teks) + "\r\n").encode("utf-8"))
    oracle["impor"]["a8_ekspor_excel.csv"] = {
        "baris": n,
        "baris_dengan_total": n + 1,
        "kolom": {"Qty": ringkas_angka(qty), "Nilai": ringkas_angka(nilai)},
    }
    kota = ["Jakarta", "Surabaya", "Medan", "Makassar"]
    m = 50
    isi = [[kota[i % 4], f"Toko {i + 1}", str(rng.randint(1, 500))] for i in range(m)]
    (KELUAR / "a8_tanpa_header.csv").write_bytes(("\n".join(";".join(r) for r in isi) + "\n").encode("utf-8"))
    oracle["impor"]["a8_tanpa_header.csv"] = {"baris": m, "kolom": {"kolom3": ringkas_angka([int(r[2]) for r in isi])}, "baris_pertama": isi[0]}


# ---------------------------------------------------------------------------
# Excel
def sisipkan_nilai_formula(path: Path, nilai: dict[str, dict[str, float]]) -> None:
    """
    openpyxl menulis formula tanpa nilai tersimpan (cache), padahal Excel selalu menyimpannya.
    Agar berkas menyerupai simpanan Excel, nilai hasil formula disisipkan ke XML lembar kerja.
    `nilai`: {nama berkas lembar di dalam zip: {alamat sel: nilai}}.
    """
    isi = {}
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            isi[info.filename] = z.read(info.filename)
    for lembar, sel in nilai.items():
        xml = isi[lembar].decode("utf-8")
        for alamat, v in sel.items():
            pola = re.compile(rf'(<c r="{alamat}"[^>]*>)<f>([^<]*)</f><v\s*/>|(<c r="{alamat}"[^>]*>)<f>([^<]*)</f><v></v>')
            xml, jml = pola.subn(lambda m: f"{m.group(1) or m.group(3)}<f>{m.group(2) or m.group(4)}</f><v>{v}</v>", xml)
            if jml != 1:
                raise RuntimeError(f"sel formula {alamat} tidak ditemukan di {lembar}")
        isi[lembar] = xml.encode("utf-8")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for nama, data in isi.items():
            z.writestr(nama, data)


def x1() -> None:
    wb = Workbook()
    formula: dict[str, dict[str, float]] = {}

    # Lembar 1 "Data": bersih, header di baris 1, tanggal bertipe tanggal, satu kolom formula
    ws = wb.active
    ws.title = "Data"
    ws.append(["Tanggal", "Kode", "Produk", "Qty", "Harga", "Total", "Catatan"])
    n = 200
    d = {x: [] for x in ["tgl", "kode", "produk", "qty", "harga", "total", "catatan"]}
    formula["xl/worksheets/sheet1.xml"] = {}
    for i in range(n):
        tgl = tanggal_acak(dt.date(2023, 1, 1), dt.date(2024, 12, 31))
        kode = f"{rng.choice([7, 45, 123, 880]):05d}"
        produk = rng.choice(["Semen 50 kg", "Cat Tembok 5L", "Paku 2\"", "Keramik 40x40", "Pipa PVC 3/4"])
        qty = rng.randint(1, 80)
        harga = float(rng.choice([12500, 67500.5, 185000, 950]))
        total = qty * harga
        catatan = rng.choice(["", "", "lunas", "tempo 30 hari"])
        for key, v in zip(d, [tgl, kode, produk, qty, harga, total, catatan]):
            d[key].append(v)
        r = i + 2
        ws.append([tgl, kode, produk, qty, harga, f"=D{r}*E{r}", catatan or None])
        ws.cell(r, 1).number_format = "DD/MM/YYYY"
        formula["xl/worksheets/sheet1.xml"][f"F{r}"] = total
    oracle["excel"]["Data"] = {
        "baris": n,
        "kolom": {
            "Tanggal": ringkas_tanggal(d["tgl"]), "Kode": ringkas_teks(d["kode"]), "Produk": ringkas_teks(d["produk"]),
            "Qty": ringkas_angka(d["qty"]), "Harga": ringkas_angka(d["harga"]), "Total": ringkas_angka(d["total"]),
            "Catatan": ringkas_teks(d["catatan"]),
        },
    }

    # Lembar 2 "Laporan": judul di atas header, sel gabungan, kolom kosong di tengah, baris total di bawah
    ws = wb.create_sheet("Laporan")
    ws["A1"] = "LAPORAN PENJUALAN BULANAN"
    ws["A1"].font = Font(bold=True, size=14)
    ws.merge_cells("A1:F1")
    ws["A2"] = "Periode: Januari - Desember 2024"
    ws.merge_cells("A2:F2")
    # baris 3 kosong, header di baris 4
    kepala = ["Wilayah", "Bulan", "Unit", None, "Penjualan", "Target"]
    for c, v in enumerate(kepala, start=1):
        if v is not None:
            ws.cell(4, c, v).font = Font(bold=True)
    wilayah = ["Barat", "Tengah", "Timur"]
    lap = {x: [] for x in ["wilayah", "bulan", "unit", "penjualan", "target"]}
    r = 5
    for w in wilayah:
        awal = r
        for b in range(12):
            unit = rng.randint(10, 500)
            penjualan = unit * rng.choice([125000, 98000, 150500])
            target = round(penjualan * rng.uniform(0.8, 1.2), -3)
            for key, v in zip(lap, [w, BULAN_ID[b], unit, penjualan, target]):
                lap[key].append(v)
            # Wilayah hanya ditulis di sel pertama kelompok (sel gabungan vertikal)
            ws.cell(r, 1, w if r == awal else None)
            ws.cell(r, 2, BULAN_ID[b])
            ws.cell(r, 3, unit)
            ws.cell(r, 5, penjualan)
            ws.cell(r, 6, target)
            r += 1
        ws.merge_cells(start_row=awal, start_column=1, end_row=r - 1, end_column=1)
    baris_total = r
    ws.cell(r, 1, "TOTAL").font = Font(bold=True)
    formula["xl/worksheets/sheet2.xml"] = {}
    for c, key in [(3, "unit"), (5, "penjualan"), (6, "target")]:
        huruf = "ABCDEF"[c - 1]
        ws.cell(r, c, f"=SUM({huruf}5:{huruf}{r - 1})")
        formula["xl/worksheets/sheet2.xml"][f"{huruf}{r}"] = sum(lap[key])
    oracle["excel"]["Laporan"] = {
        "baris": len(lap["unit"]),
        "baris_header": 4,
        "baris_total": baris_total,
        "kolom": {
            "Wilayah": {**ringkas_teks(lap["wilayah"]), "per_nilai": {w: lap["wilayah"].count(w) for w in wilayah}},
            "Bulan": ringkas_teks(lap["bulan"]),
            "Unit": ringkas_angka(lap["unit"]),
            "Penjualan": ringkas_angka(lap["penjualan"]),
            "Target": ringkas_angka(lap["target"]),
        },
    }

    # Lembar 3 "Rahasia": tersembunyi
    ws = wb.create_sheet("Rahasia")
    ws.sheet_state = "hidden"
    ws.append(["nama", "gaji"])
    for i in range(5):
        ws.append([f"Pegawai {i + 1}", 5_000_000 + i * 250_000])
    oracle["excel"]["Rahasia"] = {"baris": 5, "tersembunyi": True}

    # Lembar 4 "Tipe": tanggal bertipe tanggal vs teks, kode, ID panjang, persen, waktu, boolean
    ws = wb.create_sheet("Tipe")
    ws.append(["tgl_tanggal", "tgl_teks", "tgl_campur", "kode_teks", "id_teks", "id_angka", "persen", "waktu", "angka_teks", "kosong", "aktif", "campur"])
    n = 40
    t = {x: [] for x in ["tgl", "kode", "id_teks", "id_angka", "persen", "waktu", "angka_teks", "aktif", "campur"]}
    for i in range(n):
        tgl = tanggal_acak(dt.date(2023, 1, 1), dt.date(2024, 12, 31))
        kode = f"{rng.choice([1, 23, 123]):05d}"
        id_teks = f"{rng.randrange(10**17, 9 * 10**17)}"
        id_angka = rng.randrange(10**14, 9 * 10**14)  # 15 digit: batas presisi Excel
        persen = rng.choice([0.05, 0.125, 0.5, 1.0])
        waktu = dt.datetime(tgl.year, tgl.month, tgl.day, rng.randint(0, 23), rng.choice([0, 15, 30, 45]))
        angka = round(rng.uniform(1000, 99999), 2)
        aktif = rng.choice([True, False])
        campur = rng.randint(1, 100) if i % 8 else "n/a"
        for key, v in zip(t, [tgl, kode, id_teks, id_angka, persen, waktu, angka, aktif, campur]):
            t[key].append(v)
        ws.append([tgl, tgl.strftime("%d/%m/%Y"), tgl if i % 2 == 0 else tgl.strftime("%d/%m/%Y"), kode, id_teks, id_angka, persen, waktu, angka_id(angka, 2), None, aktif, campur])
        r = i + 2
        ws.cell(r, 1).number_format = "DD/MM/YYYY"
        if i % 2 == 0:
            ws.cell(r, 3).number_format = "DD/MM/YYYY"
        ws.cell(r, 7).number_format = "0.0%"
        ws.cell(r, 8).number_format = "DD/MM/YYYY HH:MM"
    oracle["excel"]["Tipe"] = {
        "baris": n,
        "kolom": {
            "tgl_tanggal": ringkas_tanggal(t["tgl"]),
            "tgl_teks": ringkas_tanggal(t["tgl"]),
            "tgl_campur": ringkas_tanggal(t["tgl"]),
            "kode_teks": ringkas_teks(t["kode"]),
            "id_teks": ringkas_teks(t["id_teks"]),
            "id_angka": ringkas_angka(t["id_angka"]),
            "persen": ringkas_angka(t["persen"]),
            "waktu": {"tipe": "waktu", "min": min(t["waktu"]).isoformat(sep=" "), "maks": max(t["waktu"]).isoformat(sep=" ")},
            "angka_teks": ringkas_angka(t["angka_teks"]),
            "aktif": {"tipe": "boolean", "benar": sum(t["aktif"])},
            "campur": ringkas_angka([v for v in t["campur"] if isinstance(v, int)]),
        },
    }

    path = KELUAR / "x1_laporan.xlsx"
    wb.save(path)
    sisipkan_nilai_formula(path, formula)


for fungsi in (a1, a2, a3, a4, a5, a6, a7, a8, x1):
    fungsi()

(KELUAR / "oracle-impor.json").write_text(json.dumps(oracle, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
print(f"Berkas uji impor ditulis ke {KELUAR}")
