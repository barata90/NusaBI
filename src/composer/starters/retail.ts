import { DAYS, dayInfo, isoDay, money, pad, random, round, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Jaringan toko: penjualan per baris struk, produk, toko, pelanggan, dan target bulanan toko. */
export const retail: Starter = {
  ...starterMeta('retail'),
  build(lang) {
    const L = words(lang);
    const cash = money(lang);
    const r = random(2027);

    const categories = {
      coffee: L('Coffee and tea', 'Kopi dan teh'),
      pantry: L('Pantry', 'Bahan dapur'),
      snacks: L('Snacks', 'Camilan'),
      care: L('Personal care', 'Perawatan diri'),
      house: L('Household', 'Rumah tangga'),
      kitchen: L('Kitchen', 'Peralatan dapur'),
    };
    type Category = keyof typeof categories;
    /** Nama, kategori, harga, bagian harga pokok, kelarisan, kepekaan harga. */
    const products: Array<[string, string, Category, number, number, number, number]> = [
      ['Arabica coffee beans 500 g', 'Biji kopi arabika 500 g', 'coffee', 14, 0.55, 10, -1.6],
      ['Ground coffee 250 g', 'Kopi bubuk 250 g', 'coffee', 7.5, 0.56, 9, -1.4],
      ['Coffee filters, 100', 'Saringan kopi, 100 lembar', 'coffee', 3.2, 0.4, 5, -0.6],
      ['Green tea, 50 bags', 'Teh hijau, 50 kantong', 'coffee', 5.4, 0.5, 6, -1.2],
      ['Ginger tea, 25 bags', 'Teh jahe, 25 kantong', 'coffee', 4.6, 0.5, 4, -1.1],
      ['Pasta 1 kg', 'Pasta 1 kg', 'pantry', 3.1, 0.68, 11, -0.9],
      ['Tomato sauce 400 g', 'Saus tomat 400 g', 'pantry', 2.8, 0.66, 10, -1],
      ['Olive oil 1 l', 'Minyak zaitun 1 l', 'pantry', 12.5, 0.72, 6, -1.9],
      ['Basmati rice 5 kg', 'Beras basmati 5 kg', 'pantry', 13.8, 0.75, 8, -0.8],
      ['Coconut milk 1 l', 'Santan 1 l', 'pantry', 3.4, 0.65, 6, -1],
      ['Honey 500 g', 'Madu 500 g', 'pantry', 9.2, 0.58, 4, -1.5],
      ['Dark chocolate 100 g', 'Cokelat hitam 100 g', 'snacks', 3.6, 0.5, 9, -1.8],
      ['Cashew nuts 250 g', 'Kacang mete 250 g', 'snacks', 6.2, 0.6, 6, -1.7],
      ['Potato chips 200 g', 'Keripik kentang 200 g', 'snacks', 2.4, 0.5, 12, -1.5],
      ['Dates 1 kg', 'Kurma 1 kg', 'snacks', 8.8, 0.55, 5, -1.1],
      ['Granola bars, box of 12', 'Granola batang, isi 12', 'snacks', 7.1, 0.52, 5, -1.6],
      ['Shampoo 400 ml', 'Sampo 400 ml', 'care', 6.4, 0.45, 7, -1.3],
      ['Body lotion 250 ml', 'Losion tubuh 250 ml', 'care', 7.9, 0.42, 5, -1.5],
      ['Toothpaste, pack of 3', 'Pasta gigi, isi 3', 'care', 5.9, 0.48, 7, -0.7],
      ['Sunscreen SPF 50', 'Tabir surya SPF 50', 'care', 11.5, 0.38, 4, -1.4],
      ['Laundry detergent 2 l', 'Deterjen cair 2 l', 'house', 9.8, 0.62, 8, -1.2],
      ['Dish soap 750 ml', 'Sabun cuci piring 750 ml', 'house', 3.3, 0.55, 8, -0.8],
      ['Kitchen towels, 6 rolls', 'Tisu dapur, 6 gulung', 'house', 5.2, 0.64, 8, -0.9],
      ['Waste bags, 50', 'Kantong sampah, isi 50', 'house', 4.1, 0.52, 6, -0.6],
      ['Scented candle', 'Lilin wangi', 'house', 10.5, 0.35, 3, -2.1],
      ['Coffee press 1 l', 'Alat seduh kopi 1 l', 'kitchen', 29, 0.52, 2, -2.2],
      ['Chef knife 20 cm', 'Pisau koki 20 cm', 'kitchen', 34, 0.5, 1.6, -1.8],
      ['Non-stick pan 28 cm', 'Wajan antilengket 28 cm', 'kitchen', 27, 0.55, 2, -2],
      ['Food containers, set of 5', 'Wadah makanan, isi 5', 'kitchen', 16, 0.5, 3, -1.6],
      ['Electric kettle 1.7 l', 'Ketel listrik 1,7 l', 'kitchen', 31, 0.58, 1.8, -1.9],
    ];
    const pairs: Record<number, Array<[number, number]>> = { 0: [[2, 0.34], [25, 0.05]], 1: [[2, 0.28]], 5: [[6, 0.42], [7, 0.12]], 8: [[9, 0.2]], 16: [[17, 0.22]], 20: [[22, 0.2], [21, 0.18]], 25: [[0, 0.5]] };

    /** Kota, wilayah, negara, ukuran, pertumbuhan per tahun, kedekatan dengan target. */
    const stores: Array<[string, string, string, string, number, number, number]> = [
      ['Pearl Walk', 'Doha', L('Gulf', 'Teluk'), 'Qatar', 1.25, 0.1, 1.04],
      ['Marina Gate', 'Dubai', L('Gulf', 'Teluk'), 'United Arab Emirates', 1.4, 0.12, 1.06],
      ['Corniche', 'Abu Dhabi', L('Gulf', 'Teluk'), 'United Arab Emirates', 1, 0.06, 0.99],
      ['Olaya', 'Riyadh', L('Gulf', 'Teluk'), 'Saudi Arabia', 1.15, 0.16, 1.08],
      ['Tahlia', 'Jeddah', L('Gulf', 'Teluk'), 'Saudi Arabia', 0.85, 0.04, 0.95],
      ['Bukit Bintang', 'Kuala Lumpur', L('Southeast Asia', 'Asia Tenggara'), 'Malaysia', 1.05, 0.08, 1.01],
      ['Orchard', 'Singapore', L('Southeast Asia', 'Asia Tenggara'), 'Singapore', 1.3, 0.05, 1],
      ['Kemang', 'Jakarta', L('Southeast Asia', 'Asia Tenggara'), 'Indonesia', 1.35, 0.15, 1.05],
      ['Dago', 'Bandung', L('Southeast Asia', 'Asia Tenggara'), 'Indonesia', 0.75, 0.1, 1.02],
      ['Darmo', 'Surabaya', L('Southeast Asia', 'Asia Tenggara'), 'Indonesia', 0.9, -0.05, 0.9],
    ];

    const segments: Array<[string, number]> = [[L('New', 'Baru'), 0.3], [L('Regular', 'Reguler'), 0.42], [L('Loyal', 'Setia'), 0.2], [L('Business', 'Usaha'), 0.08]];
    const ages: Array<[string, number]> = [['18-24', 0.16], ['25-34', 0.31], ['35-44', 0.26], ['45-54', 0.16], ['55+', 0.11]];
    const customers = Array.from({ length: 2600 }, (_, i) => {
      const segment = r.weighted(segments);
      const at = segment === segments[2]![0] ? 1.9 : segment === segments[3]![0] ? 2.4 : segment === segments[0]![0] ? 0.55 : 1;
      const first = Math.floor(Math.max(0, r.next() ** 1.4 * DAYS - 60));
      // Sebagian pelanggan berhenti berbelanja; sisanya bertahan sampai akhir data.
      const life = r.chance(segment === segments[0]![0] ? 0.65 : 0.32) ? Math.round(40 + 260 * r.next()) : DAYS;
      return { id: `C${pad(i + 1, 5)}`, segment, age: r.weighted(ages), gender: r.chance(0.56) ? L('Female', 'Perempuan') : L('Male', 'Laki-laki'), store: r.weighted(stores.map((s, k) => [k, s[4]] as const)), rate: at * r.between(0.4, 1.9), first, until: first + life };
    });

    /** Harga berganti tiga kali setahun, sehingga kepekaan harga dapat diukur. */
    const priceAt = products.map(() => Array.from({ length: 9 }, (_, k) => (k === 0 ? 1 : r.weighted([[1, 5], [0.9, 2], [0.82, 1], [1.08, 2], [1.15, 1]] as const))));
    const season = [0.94, 0.92, 1.02, 0.98, 1, 1.04, 0.97, 0.98, 0.95, 1, 1.1, 1.28];
    const sales: Array<Array<string | number>> = [];
    const perStoreMonth = new Map<string, number>();
    let receipt = 0;
    for (let d = 0; d < DAYS; d++) {
      const day = dayInfo(d);
      const weekend = day.weekday === 5 || day.weekday === 6 ? 1.35 : 1;
      const active = customers.filter((c) => c.first <= d && d <= c.until);
      const totalRate = active.reduce((n, c) => n + c.rate * stores[c.store]![4], 0);
      if (!totalRate) continue;
      const orders = r.poisson(11.5 * (0.82 + 0.36 * day.along) * season[day.month]! * weekend);
      for (let k = 0; k < orders; k++) {
        let left = r.next() * totalRate;
        let customer = active[0]!;
        for (const c of active) {
          left -= c.rate * stores[c.store]![4];
          if (left <= 0) {
            customer = c;
            break;
          }
        }
        const s = customer.store;
        const store = stores[s]!;
        // Setiap toko tumbuh dengan lajunya sendiri; yang menyusut kehilangan sebagian pesanannya.
        if (!r.chance(Math.min(1, (1 + store[5]! * 3 * day.along) / 1.45))) continue;
        receipt++;
        const period = Math.min(8, Math.floor((d / DAYS) * 9));
        const online = r.chance(0.14 + 0.2 * day.along);
        const lines = Math.min(6, 1 + r.poisson(customer.segment === segments[3]![0] ? 2.4 : 1.15));
        const basket = new Set<number>();
        while (basket.size < lines) {
          const p = r.weighted(products.map((x, i) => [i, x[5] * priceAt[i]![period]! ** x[6] * (x[2] === 'coffee' ? 0.85 + 0.5 * day.along : x[2] === 'care' && s < 5 ? 1.25 : x[2] === 'kitchen' ? 1.1 - 0.3 * day.along : 1)] as const));
          basket.add(p);
          for (const [other, chance] of pairs[p] ?? []) if (r.chance(chance)) basket.add(other);
        }
        for (const p of basket) {
          const x = products[p]!;
          const quantity = Math.max(1, customer.segment === segments[3]![0] ? r.int(2, 8) : 1 + r.poisson(x[3] > 15 ? 0.08 : 0.55));
          const price = cash(x[3] * priceAt[p]![period]!);
          const discount = r.chance(online ? 0.22 : 0.1) ? r.pick([0.05, 0.1, 0.15]) : 0;
          const amount = lang === 'en' ? round(quantity * price * (1 - discount), 2) : Math.round(quantity * price * (1 - discount));
          const key = `${s}|${day.iso.slice(0, 7)}`;
          perStoreMonth.set(key, (perStoreMonth.get(key) ?? 0) + amount);
          sales.push([`R${pad(receipt, 6)}`, day.iso, `S${pad(s + 1, 2)}`, `P${pad(p + 1, 2)}`, customer.id, online ? L('Online', 'Daring') : L('In store', 'Di toko'), quantity, price, discount, amount]);
        }
      }
    }
    const months = [...new Set([...perStoreMonth.keys()].map((k) => k.slice(k.indexOf('|') + 1)))].sort();
    const targets = stores.flatMap((s, i) =>
      months.map((m, k) => {
        const around = [k - 1, k, k + 1].map((x) => perStoreMonth.get(`${i}|${months[x]}`)).filter((x): x is number => x !== undefined);
        const base = around.reduce((a, b) => a + b, 0) / Math.max(1, around.length);
        const t = (base / s[6]) * r.between(0.94, 1.06);
        return [`${m}-01`, `S${pad(i + 1, 2)}`, lang === 'en' ? Math.round(t / 100) * 100 : Math.round(t / 1e6) * 1e6];
      }),
    );
    return [
      { name: L('Sales', 'Penjualan'), columns: [L('receipt_no', 'no_struk'), L('sale_date', 'tanggal'), L('store_id', 'id_toko'), L('product_id', 'id_produk'), L('customer_id', 'id_pelanggan'), L('channel', 'kanal'), L('quantity', 'jumlah'), L('unit_price', 'harga_satuan'), L('discount_rate', 'tingkat_diskon'), L('sales_amount', 'nilai_penjualan')], rows: sales },
      { name: L('Products', 'Produk'), columns: [L('product_id', 'id_produk'), L('product_name', 'nama_produk'), L('category', 'kategori'), L('unit_cost', 'harga_pokok')], rows: products.map((p, i) => [`P${pad(i + 1, 2)}`, L(p[0], p[1]), categories[p[2]], cash(p[3] * p[4])]) },
      { name: L('Stores', 'Toko'), columns: [L('store_id', 'id_toko'), L('store_name', 'nama_toko'), L('city', 'kota'), L('region', 'wilayah'), L('country', 'negara')], rows: stores.map((s, i) => [`S${pad(i + 1, 2)}`, s[0], s[1], s[2], s[3]]) },
      { name: L('Customers', 'Pelanggan'), columns: [L('customer_id', 'id_pelanggan'), L('segment', 'segmen'), L('gender', 'jenis_kelamin'), L('age_group', 'kelompok_umur'), L('joined_date', 'tanggal_daftar')], rows: customers.map((c) => [c.id, c.segment, c.gender, c.age, isoDay(c.first)]) },
      { name: L('Targets', 'Target'), columns: [L('month_start', 'awal_bulan'), L('store_id', 'id_toko'), L('target_amount', 'nilai_target')], rows: targets },
    ];
  },
};
