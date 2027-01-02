import type { Text2 } from '../templates/types';
import { phraseBase } from './words';

/**
 * Kamus arti: kata yang dipakai orang untuk hal yang sama, di prompt dan di nama kolom, dalam dua bahasa.
 * `omzet`, `turnover`, dan kolom `nilai_penjualan` semuanya berarti penjualan, sehingga prompt tidak perlu menyebut nama kolomnya.
 */

export type MeasureFormat = 'money' | 'number' | 'percent' | 'decimal';

export interface MeasureConcept {
  id: string;
  name: Text2;
  /** Kata di prompt dan di nama kolom. */
  words: string[];
  /** Kata yang hanya berlaku untuk nama kolom (terlalu umum untuk prompt). */
  columns?: string[];
  /** Kata yang hanya berlaku di prompt, bila tidak ada angka lain yang lebih cocok. */
  loose?: string[];
  agg: 'sum' | 'avg';
  format: MeasureFormat;
  /** Arah yang baik. */
  good?: 'up' | 'down';
  /** Bila dua arti sama-sama cocok, yang lebih tinggi menang ("target penjualan" adalah target). */
  rank: number;
}

export interface DimensionConcept {
  id: string;
  name: Text2;
  words: string[];
  columns?: string[];
  /** Yang dihitung bila diminta "jumlah pelanggan"; kosong berarti tidak lazim dihitung. */
  counted?: Text2;
  /** Urutan kepentingan saat prompt tidak menyebut pengelompokannya. */
  weight: number;
}

const m = (id: string, rank: number, en: string, idn: string, words: string, more: Partial<MeasureConcept> = {}): MeasureConcept => ({
  id,
  rank,
  name: { en, id: idn },
  words: words.split(',').map((w) => w.trim()),
  agg: 'sum',
  format: 'number',
  ...more,
});

export const MEASURE_CONCEPTS: MeasureConcept[] = [
  m('target', 90, 'Target', 'Target', 'target, goal, quota, budget, plan, planned amount, sales target, target penjualan, anggaran, pagu, rencana, sasaran', { format: 'money', columns: ['budgeted', 'target amount'] }),
  m('plannedTime', 88, 'Planned hours', 'Jam kerja mesin terencana', 'planned time, planned hours, planned minutes, scheduled time, scheduled hours, available time, jam terencana, waktu terencana, menit terencana', { format: 'number' }),
  m('idealOutput', 88, 'Ideal output', 'Hasil ideal', 'ideal output, theoretical output, rated output, hasil ideal, kapasitas ideal'),
  m('spend', 80, 'Ad spend', 'Belanja iklan', 'ad spend, spend, ad cost, media cost, media spend, marketing spend, campaign cost, belanja iklan, biaya iklan, biaya kampanye', { format: 'money', loose: ['belanja', 'biaya', 'cost', 'budget', 'anggaran', 'expense'] }),
  m('impressions', 80, 'Impressions', 'Tayangan', 'impression, tayangan, ad view, impresi', { good: 'up' }),
  m('clicks', 80, 'Clicks', 'Klik', 'click, klik', { good: 'up' }),
  m('conversions', 80, 'Conversions', 'Konversi', 'conversion, konversi, signup, lead, prospek, install', { good: 'up', columns: ['conversions'] }),
  m('visits', 78, 'Visits', 'Kunjungan', 'visit, session, pageview, page view, traffic, footfall, kunjungan, sesi, trafik', { good: 'up' }),
  m('premium', 80, 'Premium', 'Premi', 'premium, premi, earned premium, written premium', { format: 'money', good: 'up' }),
  m('claimPaid', 82, 'Claims paid', 'Klaim dibayar', 'claim paid, paid claim, claim amount, paid amount, claim cost, nilai klaim, klaim dibayar, biaya klaim, jumlah klaim dibayar', { format: 'money', good: 'down', loose: ['cost', 'biaya', 'paid', 'dibayar'] }),
  m('claimed', 70, 'Amount claimed', 'Klaim diajukan', 'claimed, amount claimed, claimed amount, billed amount, billed, submitted amount, diajukan, klaim diajukan, nilai diajukan, tagihan klaim', { format: 'money' }),
  m('hoursWorked', 82, 'Hours worked', 'Jam kerja', 'hour worked, hours worked, man hour, work hour, working hour, labour hour, labor hour, exposure hour, jam kerja, jam orang', { format: 'number' }),
  m('lostDays', 82, 'Lost days', 'Hari hilang', 'lost day, lost work day, day lost, days lost, hari hilang, hari kerja hilang', { good: 'down' }),
  m('defects', 78, 'Defects', 'Produk cacat', 'defect, reject, rejected, scrap, faulty, defective, cacat, produk cacat, barang cacat, afkir, ditolak', { good: 'down' }),
  m('downtime', 78, 'Downtime', 'Waktu henti', 'downtime, down time, stop time, stoppage, stopped minute, stopped hour, waktu henti, jam henti, menit henti, lama henti, durasi henti, henti mesin', { good: 'down' }),
  m('output', 70, 'Output', 'Hasil produksi', 'output, production, unit produced, units produced, produced, good unit, produksi, hasil produksi, jumlah produksi', { good: 'up', loose: ['volume', 'hasil'] }),
  m('capacity', 72, 'Capacity', 'Kapasitas', 'capacity, kapasitas', {}),
  m('cargo', 70, 'Cargo', 'Muatan', 'cargo, teu, tonnage, tonne, ton, container, freight volume, muatan, tonase, peti kemas, kargo', { good: 'up' }),
  m('delay', 78, 'Delay', 'Keterlambatan', 'delay, delay hour, late hour, day late, days late, hours late, keterlambatan, jam terlambat, hari terlambat, tunda', { agg: 'avg', format: 'decimal', good: 'down' }),
  m('fuel', 72, 'Fuel', 'Bahan bakar', 'fuel, fuel use, bunker, fuel consumption, bahan bakar, konsumsi bahan bakar, bbm', { good: 'down' }),
  m('profit', 74, 'Profit', 'Laba', 'profit, gross profit, net profit, earning, operating profit, laba, keuntungan, untung, laba kotor, laba bersih', { format: 'money', good: 'up', columns: ['margin amount', 'margin value'] }),
  m('discount', 76, 'Discount', 'Diskon', 'discount, diskon, potongan, potongan harga', { format: 'money' }),
  m('unitCost', 78, 'Unit cost', 'Harga pokok per unit', 'unit cost, cost price, harga pokok, harga pokok satuan, hpp satuan, harga beli', { agg: 'avg', format: 'money' }),
  m('price', 74, 'Price', 'Harga', 'price, unit price, list price, harga, harga satuan, harga jual', { agg: 'avg', format: 'money' }),
  m('repairCost', 76, 'Repair cost', 'Biaya perbaikan', 'repair cost, maintenance cost, biaya perbaikan, biaya pemeliharaan, ongkos perbaikan', { format: 'money', good: 'down', loose: ['cost', 'biaya'] }),
  m('repairHours', 76, 'Repair hours', 'Jam perbaikan', 'repair hour, hour to repair, labour hour, jam perbaikan, lama perbaikan', { good: 'down' }),
  m('cost', 66, 'Cost', 'Biaya', 'cost, cogs, cost of goods, cost of sales, total cost, biaya, hpp, modal, harga pokok penjualan', { format: 'money', good: 'down' }),
  m('expense', 66, 'Expenses', 'Beban', 'expense, expenditure, opex, operating expense, beban, pengeluaran, belanja', { format: 'money', good: 'down' }),
  m('salary', 72, 'Pay', 'Gaji', 'salary, pay, wage, payroll, compensation, gaji, upah, penghasilan pegawai', { agg: 'avg', format: 'money' }),
  m('stock', 72, 'Stock', 'Stok', 'stock, inventory, stock on hand, on hand, stok, persediaan, stok akhir', {}),
  m('tax', 74, 'Tax', 'Pajak', 'tax, vat, pajak, ppn', { format: 'money' }),
  m('score', 64, 'Score', 'Skor', 'score, rating, satisfaction, satisfaction score, skor, nilai kepuasan, penilaian, kepuasan, indeks kepuasan', { agg: 'avg', format: 'decimal', good: 'up' }),
  m('age', 64, 'Age', 'Umur', 'age, umur, usia', { agg: 'avg', format: 'decimal' }),
  m('duration', 62, 'Duration', 'Lama', 'duration, lead time, turnaround, turnaround time, processing time, processing day, cycle time, response time, waiting time, durasi, lama, lama proses, waktu tunggu, waktu proses, hari proses', { agg: 'avg', format: 'decimal', good: 'down' }),
  m('temperature', 62, 'Temperature', 'Suhu', 'temperature, temp, suhu, temperatur', { agg: 'avg', format: 'decimal' }),
  m('vibration', 62, 'Vibration', 'Getaran', 'vibration, getaran', { agg: 'avg', format: 'decimal', good: 'down' }),
  m('pressure', 62, 'Pressure', 'Tekanan', 'pressure, tekanan', { agg: 'avg', format: 'decimal' }),
  m('distance', 60, 'Distance', 'Jarak', 'distance, mileage, jarak, jarak tempuh', {}),
  m('weight', 60, 'Weight', 'Berat', 'weight, berat, bobot', {}),
  m('energy', 62, 'Energy use', 'Pemakaian energi', 'energy, electricity, kwh, mwh, gwh, energi, listrik, pemakaian listrik', { good: 'down' }),
  m('population', 62, 'Population', 'Penduduk', 'population, penduduk, jumlah penduduk, populasi', {}),
  m('runHours', 64, 'Running hours', 'Jam jalan', 'running hour, run hour, operating hour, run time, runtime, uptime, jam jalan, jam operasi', { good: 'up' }),
  m('revenue', 50, 'Sales', 'Penjualan', 'sales, sale, revenue, turnover, income, gmv, net sales, sales value, sales amount, gross sales, penjualan, pendapatan, omzet, omset, nilai penjualan, nilai transaksi, total penjualan, penerimaan', {
    format: 'money',
    good: 'up',
    columns: ['amount', 'total', 'net amount', 'line total', 'nilai', 'total harga', 'subtotal', 'value', 'nominal', 'jumlah bayar', 'total amount'],
  }),
  m('quantity', 48, 'Units sold', 'Unit terjual', 'quantity, qty, unit sold, units sold, unit, piece, volume sold, kuantitas, jumlah unit, unit terjual, jumlah terjual, barang terjual, pcs', { good: 'up', columns: ['jumlah', 'volume', 'terjual', 'jumlah barang'] }),
];

const d = (id: string, weight: number, en: string, idn: string, words: string, counted?: [string, string], columns?: string[]): DimensionConcept => ({
  id,
  weight,
  name: { en, id: idn },
  words: words.split(',').map((w) => w.trim()),
  ...(counted ? { counted: { en: counted[0], id: counted[1] } } : {}),
  ...(columns ? { columns } : {}),
});

export const DIMENSION_CONCEPTS: DimensionConcept[] = [
  d('category', 96, 'Category', 'Kategori', 'category, product category, product group, kategori, kategori produk, kelompok produk, golongan'),
  d('product', 92, 'Product', 'Produk', 'product, item, sku, article, merchandise, goods, produk, barang, artikel, menu', ['Products', 'Jenis produk'], ['description', 'product name', 'nama produk', 'nama barang', 'stock code']),
  d('region', 94, 'Region', 'Wilayah', 'region, area, territory, zone, wilayah, kawasan, pulau, island', ['Regions', 'Wilayah']),
  d('province', 88, 'Province', 'Provinsi', 'province, state, provinsi, prov', ['Provinces', 'Provinsi']),
  d('country', 90, 'Country', 'Negara', 'country, nation, market, negara, pasar', ['Countries', 'Negara']),
  d('city', 82, 'City', 'Kota', 'city, town, kota, kabupaten, kabupaten kota, district, regency', ['Cities', 'Kota']),
  d('store', 86, 'Store', 'Toko', 'store, shop, outlet, branch, toko, gerai, cabang, warung', ['Stores', 'Toko']),
  d('channel', 91, 'Channel', 'Kanal', 'channel, source, medium, platform, kanal, saluran, sumber', ['Channels', 'Kanal']),
  d('campaign', 84, 'Campaign', 'Kampanye', 'campaign, ad group, promo, promotion, kampanye, promosi', ['Campaigns', 'Kampanye']),
  d('customer', 70, 'Customer', 'Pelanggan', 'customer, client, buyer, shopper, member, consumer, pelanggan, pembeli, konsumen, nasabah', ['Customers', 'Pelanggan']),
  d('segment', 90, 'Segment', 'Segmen', 'segment, tier, customer segment, customer type, segmen, segmen pelanggan, tipe pelanggan', ['Segments', 'Segmen']),
  d('order', 40, 'Order', 'Pesanan', 'order, invoice, receipt, purchase order, sales order, pesanan, faktur, nota, struk, order', ['Orders', 'Pesanan'], ['transaction id', 'no transaksi', 'id transaksi', 'nomor transaksi', 'invoice no', 'trx']),
  d('payment', 74, 'Payment method', 'Cara bayar', 'payment method, payment type, payment, metode bayar, metode pembayaran, cara bayar, pembayaran'),
  d('brand', 84, 'Brand', 'Merek', 'brand, merek, merk', ['Brands', 'Merek']),
  d('subcategory', 78, 'Subcategory', 'Subkategori', 'subcategory, sub category, subkategori, sub kategori'),
  d('machine', 88, 'Machine', 'Mesin', 'machine, equipment, asset, unit mesin, mesin, alat, peralatan', ['Machines', 'Mesin'], ['machine id', 'equipment id', 'asset id']),
  d('line', 90, 'Line', 'Lini', 'production line, line, lini, lini produksi, jalur produksi', ['Lines', 'Lini']),
  d('shift', 84, 'Shift', 'Sif', 'shift, crew, sif, regu', ['Shifts', 'Sif']),
  d('site', 90, 'Site', 'Lokasi kerja', 'site, plant, factory, facility, location, lokasi, pabrik, fasilitas', ['Sites', 'Lokasi']),
  d('reason', 92, 'Reason', 'Penyebab', 'reason, cause, root cause, stop reason, alasan, penyebab, sebab, sebab henti', ['Reasons', 'Penyebab']),
  d('type', 80, 'Type', 'Jenis', 'type, kind, jenis, tipe, macam'),
  d('status', 76, 'Status', 'Status', 'status, state of order, kondisi, hasil'),
  d('severity', 86, 'Severity', 'Tingkat keparahan', 'severity, seriousness, keparahan, tingkat keparahan'),
  d('department', 88, 'Department', 'Bagian', 'department, division, team, work unit, departemen, divisi, bagian, tim, unit kerja', ['Departments', 'Bagian']),
  d('employee', 66, 'Employee', 'Pegawai', 'employee, staff, worker, salesperson, sales rep, agent, pegawai, karyawan, pekerja, tenaga kerja, sales person', ['Employees', 'Pegawai']),
  d('position', 74, 'Position', 'Jabatan', 'position, job title, role, occupation, jabatan, posisi, pekerjaan, profesi'),
  d('supplier', 82, 'Supplier', 'Pemasok', 'supplier, vendor, provider, pemasok, penyedia, hospital, rumah sakit, klinik', ['Suppliers', 'Pemasok']),
  d('warehouse', 86, 'Warehouse', 'Gudang', 'warehouse, depot, gudang', ['Warehouses', 'Gudang']),
  d('gender', 80, 'Gender', 'Jenis kelamin', 'gender, sex, jenis kelamin'),
  d('ageGroup', 82, 'Age group', 'Kelompok umur', 'age group, age band, kelompok umur, kelompok usia, rentang usia'),
  d('education', 74, 'Education', 'Pendidikan', 'education, education level, pendidikan, tingkat pendidikan'),
  d('device', 76, 'Device', 'Perangkat', 'device, perangkat, gawai'),
  d('vessel', 84, 'Vessel', 'Kapal', 'vessel, ship, truck, vehicle, kapal, kendaraan, truk, armada', ['Vessels', 'Kapal']),
  d('route', 92, 'Route', 'Rute', 'route, lane, trade lane, service, rute, lintasan, trayek, jalur', ['Routes', 'Rute']),
  d('port', 84, 'Port', 'Pelabuhan', 'port, terminal, pelabuhan, origin, destination, asal, tujuan', ['Ports', 'Pelabuhan']),
  d('plan', 86, 'Plan', 'Paket', 'plan name, policy type, product line, plan type, coverage, paket, jenis polis, lini produk'),
  d('sector', 86, 'Sector', 'Sektor', 'sector, industry, sektor, industri, lapangan usaha', ['Sectors', 'Sektor']),
  d('question', 82, 'Question', 'Pertanyaan', 'question, pertanyaan, item pertanyaan', ['Questions', 'Pertanyaan']),
  d('answer', 78, 'Answer', 'Jawaban', 'answer, response option, jawaban, pilihan jawaban'),
  d('policy', 50, 'Policy', 'Polis', 'policy, policyholder, polis, pemegang polis', ['Policies', 'Polis']),
  d('claim', 48, 'Claim', 'Klaim', 'claim, klaim', ['Claims', 'Klaim']),
  d('incident', 50, 'Incident', 'Insiden', 'incident, accident, injury, injured, hurt, event, insiden, kecelakaan, cedera, celaka, terluka, kejadian', ['Incidents', 'Insiden']),
  d('failure', 50, 'Failure', 'Kerusakan', 'failure, breakdown, work order, kerusakan, kegagalan, perintah kerja', ['Failures', 'Kerusakan']),
  d('respondent', 50, 'Respondent', 'Responden', 'respondent, interview, panelist, responden, wawancara', ['Interviews', 'Wawancara']),
  d('voyage', 50, 'Voyage', 'Pelayaran', 'voyage, trip, shipment, delivery, pelayaran, perjalanan, pengiriman', ['Voyages', 'Pelayaran']),
  d('owner', 68, 'Owner', 'Pemilik', 'owner, manager, pemilik, penanggung jawab, manajer'),
];

export const MEASURE_BY_ID = new Map(MEASURE_CONCEPTS.map((c) => [c.id, c]));
export const DIMENSION_BY_ID = new Map(DIMENSION_CONCEPTS.map((c) => [c.id, c]));

interface Phrase<T> {
  words: string[];
  concept: T;
  columnOnly: boolean;
}

function phrases<T extends { words: string[]; columns?: string[] }>(concepts: T[]): Phrase<T>[] {
  return concepts.flatMap((concept) => [
    ...concept.words.map((w) => ({ words: phraseBase(w).split(' '), concept, columnOnly: false })),
    ...(concept.columns ?? []).map((w) => ({ words: phraseBase(w).split(' '), concept, columnOnly: true })),
  ]);
}

export const MEASURE_PHRASES = phrases(MEASURE_CONCEPTS);
export const DIMENSION_PHRASES = phrases(DIMENSION_CONCEPTS);

/** Letak sebuah frasa di dalam urutan kata, atau -1. */
export function indexOfPhrase(words: string[], phrase: string[]): number {
  outer: for (let i = 0; i + phrase.length <= words.length; i++) {
    for (let j = 0; j < phrase.length; j++) if (words[i + j] !== phrase[j]) continue outer;
    return i;
  }
  return -1;
}

/** Arti sebuah kolom angka dari namanya; frasa yang lebih panjang dan arti yang lebih khusus menang. */
export function measureConceptOf(words: string[]): MeasureConcept | undefined {
  let best: { score: number; concept: MeasureConcept } | undefined;
  for (const p of MEASURE_PHRASES) {
    if (indexOfPhrase(words, p.words) < 0) continue;
    const whole = p.words.length === words.length ? 25 : 0;
    const score = p.concept.rank + p.words.length * 12 + whole - (p.columnOnly && !whole ? 20 : 0);
    if (!best || score > best.score) best = { score, concept: p.concept };
  }
  return best?.concept;
}

/** Arti sebuah kolom kelompok dari namanya. */
export function dimensionConceptOf(words: string[]): DimensionConcept | undefined {
  let best: { score: number; concept: DimensionConcept } | undefined;
  for (const p of DIMENSION_PHRASES) {
    const at = indexOfPhrase(words, p.words);
    if (at < 0) continue;
    // Kata terakhir di nama Inggris dan kata pertama di nama Indonesia menyebut halnya: "customer segment", "segmen pelanggan".
    const score = p.words.length * 20 + (p.words.length === words.length ? 30 : 0) + p.concept.weight / 20;
    if (!best || score > best.score) best = { score, concept: p.concept };
  }
  return best?.concept;
}
