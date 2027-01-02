import type { Lang } from '../composer/words';

/**
 * Prompt tambahan untuk menguji mesin perancang (src/composer/): cara orang sungguhan menulis permintaan, termasuk salah ketik,
 * nama kota, relasi yang disebut sendiri, dan permintaan yang tidak dapat dijawab datanya.
 */
export const MORE_PROMPTS: Record<string, Record<Lang, string[]>> = {
  retail: {
    en: [
      'Build a beautiful sales dashboard',
      'I want to see revenue by city on a map, and a donut of sales by channel. Dark mode please',
      'sales vs target per store in 2026, only Southeast Asia',
      'Monthly sales for Jakarta and Bandung, pie chart of payment, number of customers by segment',
      'Just one bar chart: top 5 stores by profit margin',
      'Connect Sales with Products by product id and Stores by store id. Then show sales by category and by city, and let me filter by region and year',
      'Page 1: overview with KPIs for sales, orders and customers. Page 2: products with a treemap by category and product, and a table of the bottom 10 products by margin. Page 3: forecast of sales for the next quarter',
      'average order value by weekday and age group',
      'Sales 2025 vs 2026 by month, and share of online sales',
      'For each store show monthly sales as small multiples',
      'relationship between price and units sold per product',
      'salse by prodct categry montly',
      'Which products are often bought together?',
      'Pareto of sales by product, cumulative sales this year, growth of sales by region',
      'sales of "Honey 500 g" each month since 2025',
      'How are we doing?',
    ],
    id: [
      'buatkan dashboard penjualan yang menarik',
      'hubungkan tabel penjualan dengan produk lewat id produk, lalu tampilkan omzet per kategori dan per kota, bisa difilter per wilayah dan tahun',
      'penjualan per bulan tahun 2026 khusus Jakarta, diagram lingkaran per kanal, dan jumlah pelanggan per segmen',
      '5 toko dengan penjualan terendah dan 10 produk terlaris, mode gelap warna hijau',
      'rata-rata harga per kategori, hubungan antara harga dan unit terjual per produk',
      'halaman 1 ringkasan: kpi penjualan, pesanan, pelanggan. halaman 2: peta penjualan per negara dan tabel rincian toko',
      'bandingkan penjualan 2025 dan 2026 tiap bulan, tanpa Surabaya',
      'kenapa laba turun?',
      'proyeksi penjualan setahun ke depan',
      'berapa jumlah pelanggan baru per bulan',
    ],
  },
  safety: {
    en: ['TRIR and LTIFR by site against last year, incidents by cause as a Pareto, lost days each month, calendar of incidents, filter by worker type', 'Are contractors hurt more often than employees?'],
    id: ['TRIR per lokasi, insiden per penyebab, hari hilang bulanan, saring menurut jenis pekerja'],
  },
  factory: { en: ['OEE by machine as a bar chart with the worst first, stops by reason in a treemap, output per shift stacked by line'], id: ['OEE per mesin, henti mesin menurut sebab henti, hasil produksi harian 90 hari terakhir'] },
  claims: { en: ['loss ratio by plan and region heatmap, denied claims by hospital, average processing days trend'], id: ['rasio klaim per paket dan wilayah, rata-rata hari proses per rumah sakit, klaim ditolak per rumah sakit'] },
  survey: { en: ['cross table of brand by country, satisfaction by age group and gender, distribution of recommend score', 'what drives satisfaction?'], id: ['tabulasi silang merek per negara, kepuasan per kelompok umur'] },
  shipping: { en: ['utilisation by route and month as heatmap, revenue per voyage by vessel, on-time rate trend, fuel per teu by size class'], id: ['keterisian kapal per rute, porsi tepat waktu bulanan, pendapatan per pelayaran'] },
  equipment: { en: ['failures by plant and failure mode, MTBF by machine type, vibration over time by plant', 'repair cost this year vs last year'], id: ['biaya perbaikan per pabrik, kerusakan per jenis mesin, tren getaran'] },
};
