# Tanya-jawab atas laporan contoh NusaMart

Tiga belas pertanyaan berbahasa Indonesia tentang data penjualan NusaMart (laporan contoh di `samples/`), masing-masing dengan ekspresi *measure* NusaBI yang menjawabnya dan jawaban yang dihitung langsung dari CSV oleh pembangkit (bukan oleh NusaBI). Dipakai sebagai set evaluasi asisten (Sub-fase 3C dan asisten agentik Sub-fase 3E): *measure* yang dibuat asisten dapat dibandingkan dengan `ekspresi_measure` dan `jawaban`.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `pertanyaan.csv` | 13 | `id`, `pertanyaan`, `ekspresi_measure`, `jawaban`, `satuan` (rupiah, transaksi, unit, toko, rasio) |

Ekspresi merujuk *measure* laporan contoh (mis. `[Total Penjualan]`, `[Capaian Target]`) dan kolom modelnya (mis. `Kalender[tahun]`, `Produk[kategori]`). `src/test/datasets.test.ts` memuat laporan contoh, menghitung setiap ekspresi dengan engine NusaBI, dan memastikan hasilnya sama dengan `jawaban` (toleransi relatif 10^-12). `src/assistant/assistant.test.ts` menjalankan setiap ekspresi lewat alat agen `create_measure` (kompilasi, pemeriksaan nilai teks, nilai total di DuckDB) dan membandingkan nilainya dengan `jawaban` yang sama. Jawaban berjenis rasio ditulis dengan 15 digit penting.

## Langkah demo

1. Buka laporan contoh (**Buka laporan contoh**).
2. Di tampilan **Model**, buat *measure* baru dan tempelkan salah satu `ekspresi_measure`; pratinjau editor menampilkan angka yang sama dengan `jawaban`.
3. Bila asisten aktif (lihat `docs/DEPLOY.md` bagian 5, atau `npm run dev` dengan `ANTHROPIC_API_KEY`), klik **Tanya asisten**, tempelkan salah satu `pertanyaan`, dan bandingkan nilai *measure* di log aksi dengan `jawaban`.

Lisensi: CC0 1.0 (data sintetis NusaBI, dibangkitkan `npm run datasets:sintetis`).
