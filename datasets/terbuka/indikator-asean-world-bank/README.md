# Indikator pembangunan Indonesia dan lima negara ASEAN, 1990–2024

Sembilan indikator World Development Indicators untuk Indonesia, Malaysia, Thailand, Filipina, Vietnam, dan Singapura: PDB, pertumbuhan PDB, PDB per kapita, inflasi, penduduk, angka harapan hidup, pengangguran, akses listrik, dan luas hutan.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `nilai_indikator.csv` | 1.847 | `kode_negara`, `negara`, `kode_indikator`, `tahun`, `nilai` |
| `indikator.csv` | 9 | `kode_indikator`, `nama_indikator` (Indonesia), `nama_asli` (World Bank), `sumber_organisasi` |

Format panjang: satu baris per negara, indikator, dan tahun; tahun tanpa nilai tidak disertakan. Relasi: `Nilai indikator[kode_indikator]` → `Indikator[kode_indikator]`.

## Sumber, lisensi, pengolahan

- Sumber: World Bank, World Development Indicators, API v2 (`api.worldbank.org`). Sumber asli setiap indikator (mis. IMF untuk inflasi, ILO untuk pengangguran, FAO untuk luas hutan) ada di kolom `sumber_organisasi`.
- Lisensi: CC BY 4.0. Katalog data World Bank: "This dataset is licensed under Creative Commons Attribution 4.0".
- Atribusi: "Sumber: World Bank, World Development Indicators."
- Pengolahan: nama negara dan nama indikator berbahasa Indonesia ditambahkan; nama asli tetap disimpan.

## Contoh measure

Nama tabel bawaan saat diimpor: Nilai indikator dan Indikator.

```
PDB (miliar US$) = CALCULATE(SUM('Nilai indikator'[nilai]), 'Nilai indikator'[kode_indikator] = "NY.GDP.MKTP.CD") / 1000000000
Pertumbuhan PDB (%) = CALCULATE(AVERAGE('Nilai indikator'[nilai]), 'Nilai indikator'[kode_indikator] = "NY.GDP.MKTP.KD.ZG")
Inflasi (%) = CALCULATE(AVERAGE('Nilai indikator'[nilai]), 'Nilai indikator'[kode_indikator] = "FP.CPI.TOTL.ZG")
Penduduk (juta) = CALCULATE(SUM('Nilai indikator'[nilai]), 'Nilai indikator'[kode_indikator] = "SP.POP.TOTL") / 1000000
```

## Langkah demo

1. Impor kedua berkas, buat relasi, dan buat measure di atas.
2. Grafik garis `PDB (miliar US$)` dengan sumbu `tahun` dan legenda `negara`.
3. Slicer `negara` (pilih Indonesia) dan visual **Insight otomatis**: Nilai `Pertumbuhan PDB (%)`, Waktu `tahun` (kolom angka, deret menurut tahun). Krisis 1998 dan pandemi 2020 ditandai di bawah rentang harapan.
4. Transformasi *pivot* kolom `kode_indikator` untuk membentuk tabel lebar satu kolom per indikator.
