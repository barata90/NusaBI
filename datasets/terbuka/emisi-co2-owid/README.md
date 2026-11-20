# Emisi CO2 negara ASEAN, Asia, dan dunia, 1965–2025

Emisi karbon dioksida tahunan dan komposisinya menurut sumber (batu bara, minyak, gas, semen, *flaring*) untuk sepuluh negara ASEAN serta agregat Asia dan dunia.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `co2.csv` | 732 | `country`, `year`, `iso_code`, `population`, `gdp`, `co2`, `co2_per_capita`, `co2_growth_prct`, `coal_co2`, `oil_co2`, `gas_co2`, `cement_co2`, `flaring_co2`, `share_global_co2` |

Nama kolom asli OWID dipertahankan agar sesuai dengan buku kodenya (`owid-co2-codebook.csv` di repositori sumber). Satuan menurut buku kode: emisi dalam juta ton CO2 (tidak termasuk perubahan tata guna lahan), `co2_per_capita` ton per orang, `share_global_co2` persen, dan `gdp` dalam dolar internasional harga 2011 (Maddison Project, tersedia sampai 2022). Tahun terakhir dapat berupa estimasi awal Global Carbon Project; periksa buku kode sebelum menafsirkannya. Baris `Asia` dan `World` adalah agregat: jangan dijumlahkan bersama baris negara.

## Sumber, lisensi, pengolahan

- Sumber: Our World in Data, CO2 and Greenhouse Gas Emissions (`github.com/owid/co2-data`), dengan data emisi dari Global Carbon Project (Global Carbon Budget).
- Lisensi: CC BY 4.0 untuk materi OWID ("All visualizations, data, and code produced by Our World in Data are completely open access under the Creative Commons BY license"); data pihak ketiga mengikuti lisensi sumbernya (Global Carbon Budget: CC BY 4.0).
- Atribusi: sebutkan Our World in Data dan Global Carbon Project.
- Pengolahan: dipilih 12 wilayah sejak 1965 dan 14 kolom. Repositori sumber ini tidak lagi diperbarui oleh OWID (data terbaru dipindahkan ke katalog OWID).

## Contoh measure

Nama tabel bawaan saat diimpor: Co2.

```
Emisi CO2 = SUM(Co2[co2])
Emisi Batu Bara = SUM(Co2[coal_co2])
Emisi Minyak = SUM(Co2[oil_co2])
Emisi Gas = SUM(Co2[gas_co2])
Porsi Batu Bara = DIVIDE([Emisi Batu Bara], [Emisi CO2])
```

## Langkah demo

1. Impor `co2.csv` dan buat measure di atas.
2. Filter halaman `country` = Indonesia; grafik area bertumpuk `Emisi Batu Bara`, `Emisi Minyak`, `Emisi Gas` dengan sumbu `year`.
3. Grafik sebar per negara (filter tahun 2022, tahun terakhir yang memuat `gdp`): `gdp` terhadap `co2_per_capita`, ukuran `population`.
