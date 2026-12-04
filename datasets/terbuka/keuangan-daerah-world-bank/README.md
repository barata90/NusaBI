# Realisasi APBD 34 provinsi menurut jenis pendapatan dan belanja, 2012–2020

Realisasi pendapatan (lima jenis) dan belanja (empat jenis menurut klasifikasi ekonomi) pemerintah provinsi di Indonesia, per tahun, dari Indonesia Database for Policy and Economic Research (INDO-DAPOER) World Bank. Dataset ini adalah data riil untuk template laporan **Keuangan** (Sub-fase 3B).

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `realisasi_apbd.csv` | 2.736 | `region`, `year`, `indicator_code`, `value_idr` |
| `indicators.csv` | 9 | `indicator_code`, `indicator_name`, `category` (`Revenue`/`Expenditure`) |
| `reported_totals.csv` | 304 | `region`, `year`, `total_revenue_idr`, `total_expenditure_idr` |

Format panjang: satu baris per provinsi, tahun, dan jenis pendapatan/belanja; nilai dalam rupiah. Kalimantan Utara (provinsi baru) hanya punya data 2014–2020, jadi 34 provinsi × 9 tahun menjadi 304 pasangan provinsi-tahun. Relasi: `Realisasi apbd[indicator_code]` → `Indicators[indicator_code]`.

`reported_totals.csv` berisi total pendapatan dan total belanja yang dilaporkan World Bank secara terpisah. Jumlah lima jenis pendapatan dan jumlah empat jenis belanja sama dengan kedua total itu untuk ke-608 nilai; test `src/templates/templates.test.ts` memeriksa angka template keuangan terhadap berkas ini.

## Sumber, lisensi, pengolahan

- Sumber: World Bank, Indonesia Database for Policy and Economic Research (INDO-DAPOER), API v2 sumber 45; data asli dari Kementerian Keuangan (DJPK).
- Lisensi: CC BY 4.0 (katalog data World Bank untuk INDO-DAPOER).
- Atribusi: "Sumber: World Bank, Indonesia Database for Policy and Economic Research (INDO-DAPOER)."
- Pengolahan: hanya wilayah provinsi (nama berakhiran ", Prop."), tahun 2012–2020, dan sembilan indikator di `indicators.csv`; nilai apa adanya.

## Contoh measure

Nama tabel bawaan saat diimpor: Realisasi apbd dan Indicators.

```
Pendapatan = CALCULATE(SUM('Realisasi apbd'[value_idr]), Indicators[category] = "Revenue")
Belanja = CALCULATE(SUM('Realisasi apbd'[value_idr]), Indicators[category] = "Expenditure")
Surplus = [Pendapatan] - [Belanja]
```

Angka acuan: total pendapatan 34 provinsi tahun 2020 Rp333,22 triliun, total belanja Rp335,62 triliun.

## Langkah demo

1. **File** → **Laporan dari template** → **Keuangan** → **Coba dengan data contoh** (atau impor `realisasi_apbd.csv` dan `indicators.csv`, lalu **Pakai data saya**).
2. Dialog pencocokan memetakan `region` ke Kode Unit, `year` ke Tahun (tanggal dibentuk sebagai 1 Januari tahun itu), `indicator_code` ke Kode Akun, dan `value_idr` ke Nilai. Pada tabel akun, nilai `Revenue` dipetakan ke Pendapatan dan `Expenditure` ke Beban.
3. Tabel unit dibentuk dari kolom provinsi. Halaman **Anggaran** tidak dibuat karena dataset ini tidak punya tabel anggaran.
