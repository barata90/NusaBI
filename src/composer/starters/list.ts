import type { Text2 } from '../../templates/types';
import type { Lang } from '../words';

/** Keterangan data contoh. Terpisah dari pembuatnya, supaya Beranda dapat menampilkannya tanpa memuat pembuat datanya. */
export interface StarterMeta {
  id: string;
  name: Text2;
  about: Text2;
  /** Mata uang di versi Inggris dan Indonesia. */
  currency?: Record<Lang, string>;
  prompts: Text2[];
}

export const STARTER_LIST: StarterMeta[] = [
  {
    id: 'retail',
    name: { en: 'Retail chain', id: 'Jaringan toko' },
    about: { en: 'Receipt lines from ten stores over three years, with products, customers and monthly targets.', id: 'Baris struk dari sepuluh toko selama tiga tahun, beserta produk, pelanggan, dan target bulanannya.' },
    currency: { en: 'USD', id: 'IDR' },
    prompts: [
      { en: 'Executive sales dashboard: sales, profit margin and orders against last year, monthly trend, top 10 products, and sales by category and region', id: 'Dashboard penjualan untuk direksi: penjualan, margin laba, dan pesanan dibanding tahun lalu, tren bulanan, 10 produk teratas, serta penjualan per kategori dan wilayah' },
      { en: 'Which stores miss their target in 2026? Show a gauge, a ranking of stores against target, and the monthly gap', id: 'Toko mana yang tidak mencapai target di 2026? Tampilkan gauge, urutan toko terhadap target, dan selisih bulanannya' },
      { en: 'Forecast sales for the next 6 months and show what drives profit', id: 'Ramalkan penjualan 6 bulan ke depan dan tunjukkan apa yang mempengaruhi laba' },
      { en: 'Compare customer segments: sales per customer, retention, and a heatmap of category by region', id: 'Bandingkan segmen pelanggan: penjualan per pelanggan, retensi, dan heatmap kategori per wilayah' },
    ],
  },
  {
    id: 'marketing',
    name: { en: 'Advertising campaigns', id: 'Kampanye iklan' },
    about: { en: 'Daily spend, clicks and sales of 36 campaigns in six markets, and the ads each buyer saw first.', id: 'Belanja, klik, dan penjualan harian dari 36 kampanye di enam negara, serta iklan yang dilihat pembeli lebih dulu.' },
    currency: { en: 'USD', id: 'IDR' },
    prompts: [
      { en: 'Campaign performance: ROAS, ad spend, conversions and cost per conversion against last year, monthly spend and sales, ROAS by channel, top 10 campaigns by sales', id: 'Kinerja kampanye: ROAS, belanja iklan, konversi, dan biaya per konversi dibanding tahun lalu, belanja dan penjualan bulanan, ROAS per kanal, 10 kampanye teratas menurut penjualan' },
      { en: 'Funnel from impressions to clicks to conversions, and click-through rate by market and channel as a heatmap', id: 'Corong dari tayangan ke klik ke konversi, dan rasio klik per negara dan kanal dalam heatmap' },
      { en: 'Find days with unusual spend in 2026 and compare the channels month by month', id: 'Temukan hari dengan belanja yang tidak biasa di 2026 dan bandingkan kanal setiap bulan' },
    ],
  },
  {
    id: 'factory',
    name: { en: 'Factory lines', id: 'Lini pabrik' },
    about: { en: 'Output, stops and defects of eight machines on three lines, one row per shift.', id: 'Hasil, henti, dan cacat delapan mesin di tiga lini, satu baris per sif.' },
    prompts: [
      { en: 'Production dashboard: OEE, output, defect rate and downtime against last year, OEE by line each month, a Pareto of downtime by stop reason', id: 'Dashboard produksi: OEE, hasil produksi, tingkat cacat, dan waktu henti dibanding tahun lalu, OEE per lini setiap bulan, pareto waktu henti menurut penyebab' },
      { en: 'Why is the defect rate high? Show a heatmap of defect rate by machine and shift, and the daily trend with unusual days', id: 'Mengapa tingkat cacat tinggi? Tampilkan heatmap tingkat cacat per mesin dan sif, serta tren harian dengan hari yang tidak biasa' },
      { en: 'Wallboard for the big screen: output, OEE and downtime of the last 30 days, dark mode', id: 'Papan layar besar: hasil produksi, OEE, dan waktu henti 30 hari terakhir, mode gelap' },
    ],
  },
  {
    id: 'equipment',
    name: { en: 'Pumps and compressors', id: 'Pompa dan kompresor' },
    about: { en: 'Weekly sensor readings of 60 machines at four plants and every repair: what fails, when, and what it costs.', id: 'Pembacaan sensor mingguan 60 mesin di empat pabrik dan setiap perbaikannya: apa yang rusak, kapan, dan berapa biayanya.' },
    currency: { en: 'USD', id: 'IDR' },
    prompts: [
      { en: 'Maintenance dashboard: hours between failures, failures, repair cost and repair hours against last year, failures by failure mode, monthly repair cost, top 10 machines by repair cost', id: 'Dashboard pemeliharaan: jam antar kerusakan, kerusakan, biaya perbaikan, dan jam perbaikan dibanding tahun lalu, kerusakan menurut jenis kerusakan, biaya perbaikan bulanan, 10 mesin teratas menurut biaya perbaikan' },
      { en: 'What goes with a failure? Show the drivers of failed next month and vibration by plant over time', id: 'Apa yang menyertai kerusakan? Tampilkan faktor rusak bulan depan dan getaran per pabrik dari waktu ke waktu' },
    ],
  },
  {
    id: 'shipping',
    name: { en: 'Container shipping', id: 'Pelayaran peti kemas' },
    about: { en: '2,819 voyages of fourteen ships on nine routes, with cargo, fuel and delays.', id: '2.819 pelayaran empat belas kapal di sembilan rute, beserta muatan, bahan bakar, dan keterlambatannya.' },
    currency: { en: 'USD', id: 'IDR' },
    prompts: [
      { en: 'Fleet dashboard: capacity used, on-time rate, cargo and revenue against last year, capacity used by route, monthly cargo, top 10 vessels by delay', id: 'Dashboard armada: kapasitas terpakai, porsi tepat waktu, muatan, dan pendapatan dibanding tahun lalu, kapasitas terpakai per rute, muatan bulanan, 10 kapal teratas menurut keterlambatan' },
      { en: 'What explains the delays? Compare routes and vessels, and show on-time rate by route and month as a heatmap', id: 'Apa yang menjelaskan keterlambatan? Bandingkan rute dan kapal, dan tampilkan porsi tepat waktu per rute dan bulan dalam heatmap' },
    ],
  },
  {
    id: 'safety',
    name: { en: 'Safety at work', id: 'Keselamatan kerja' },
    about: { en: 'Every incident at six sites, with the hours worked, near-miss reports and training each month.', id: 'Setiap insiden di enam lokasi, beserta jam kerja, laporan nyaris celaka, dan pelatihan setiap bulan.' },
    prompts: [
      { en: 'Safety dashboard: TRIR, LTIFR, incidents and lost days against last year, TRIR by site, monthly incidents, causes of incidents', id: 'Dashboard keselamatan: TRIR, LTIFR, insiden, dan hari hilang dibanding tahun lalu, TRIR per lokasi, insiden bulanan, penyebab insiden' },
      { en: 'Do near-miss reports and training go with fewer incidents? Show the relationship by site and a calendar of incidents', id: 'Apakah laporan nyaris celaka dan pelatihan berkaitan dengan insiden yang lebih sedikit? Tampilkan hubungannya per lokasi dan kalender insiden' },
    ],
  },
  {
    id: 'claims',
    name: { en: 'Health insurance claims', id: 'Klaim asuransi kesehatan' },
    about: { en: '14,617 claims with their hospital, diagnosis and processing time, 3,500 policies, and the premium of each month.', id: '14.617 klaim beserta rumah sakit, diagnosis, dan lama prosesnya, 3.500 polis, dan premi setiap bulan.' },
    currency: { en: 'USD', id: 'IDR' },
    prompts: [
      { en: 'Claims overview for the board: loss ratio, claims paid, premium and average claim against last year, loss ratio by plan, monthly claims paid, top 10 hospitals by claims paid', id: 'Ringkasan klaim untuk direksi: rasio klaim, klaim dibayar, premi, dan rata-rata klaim dibanding tahun lalu, rasio klaim per paket, klaim dibayar bulanan, 10 rumah sakit teratas menurut klaim dibayar' },
      { en: 'Where do claims take too long? Processing days by hospital and claim status, a distribution, and a table of the slowest hospitals', id: 'Di mana klaim terlalu lama? Hari proses per rumah sakit dan status klaim, sebarannya, dan tabel rumah sakit yang paling lambat' },
    ],
  },
  {
    id: 'survey',
    name: { en: 'Customer survey', id: 'Survei pelanggan' },
    about: { en: '4,800 online interviews in four markets: satisfaction, ratings of six features, and who answered too fast.', id: '4.800 wawancara daring di empat negara: kepuasan, penilaian enam hal, dan siapa yang mengisi terlalu cepat.' },
    prompts: [
      { en: 'Satisfaction by country and age group, the monthly trend, and what drives satisfaction', id: 'Kepuasan per negara dan kelompok umur, tren bulanan, dan apa yang mempengaruhi kepuasan' },
      { en: 'Compare men and women: satisfaction, recommend score and brand used, with a cross table of brand by country', id: 'Bandingkan laki-laki dan perempuan: kepuasan, skor rekomendasi, dan merek yang dipakai, dengan tabel silang merek per negara' },
    ],
  },
];

export const starterMeta = (id: string): StarterMeta => STARTER_LIST.find((s) => s.id === id)!;

/** Gambar dashboard yang dibuat prompt pertamanya (dibuat oleh scripts/projects/images.mjs). */
export const starterImageUrl = (id: string, lang: Lang): string => `${import.meta.env.BASE_URL}starters/${id}-${lang}.webp`;
