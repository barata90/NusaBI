# Tanya-jawab atas laporan contoh NusaMart

Tiga belas pertanyaan berbahasa Indonesia tentang data penjualan NusaMart (laporan contoh di `samples/`), masing-masing dengan ekspresi *measure* NusaBI yang menjawabnya dan jawaban yang dihitung langsung dari CSV oleh pembangkit (bukan oleh NusaBI). Disiapkan sebagai set evaluasi asisten bahasa alami (rencana Fase 3): usulan asisten dapat dibandingkan dengan `ekspresi_measure` dan `jawaban`.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `pertanyaan.csv` | 13 | `id`, `pertanyaan`, `ekspresi_measure`, `jawaban`, `satuan` (rupiah, transaksi, unit, toko, rasio) |

Ekspresi merujuk *measure* laporan contoh (mis. `[Total Penjualan]`, `[Capaian Target]`) dan kolom modelnya (mis. `Kalender[tahun]`, `Produk[kategori]`). `src/test/datasets.test.ts` memuat laporan contoh, menghitung setiap ekspresi dengan engine NusaBI, dan memastikan hasilnya sama dengan `jawaban` (toleransi relatif 10^-12). Jawaban berjenis rasio ditulis dengan 15 digit penting.

## Langkah demo

1. Buka laporan contoh (**Buka laporan contoh**).
2. Di tampilan **Model**, buat *measure* baru dan tempelkan salah satu `ekspresi_measure`; pratinjau editor menampilkan angka yang sama dengan `jawaban`.

Lisensi: CC0 1.0 (data sintetis NusaBI, dibangkitkan `npm run datasets:sintetis`).
