import { DAYS, dayInfo, isoDay, money, pad, random, round, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Kampanye iklan: hasil harian setiap kampanye, daftar kampanye, dan urutan sentuhan pelanggan sebelum membeli. */
export const marketing: Starter = {
  ...starterMeta('marketing'),
  build(lang) {
    const L = words(lang);
    const cash = money(lang);
    const r = random(515);
    /** Kanal: biaya per seribu tayangan, rasio klik, tingkat konversi, nilai pesanan. */
    const channels: Record<string, [number, number, number, number]> = {
      [L('Search', 'Pencarian')]: [9, 0.046, 0.029, 46],
      [L('Social', 'Media sosial')]: [5.2, 0.014, 0.027, 41],
      [L('Video', 'Video')]: [7.4, 0.008, 0.021, 44],
      [L('Display', 'Display')]: [2.1, 0.0035, 0.014, 39],
      [L('Creators', 'Kreator')]: [8.6, 0.021, 0.029, 43],
      [L('Email', 'Surel')]: [3, 0.028, 0.033, 45],
    };
    /** Surel murah: belanjanya sepersepuluh kanal lain. */
    const scale = [1.15, 1, 0.9, 0.7, 0.75, 0.1];
    const names = Object.keys(channels);
    const markets: Array<[string, number, number]> = [['Singapore', 1, 1.5], ['Malaysia', 1.1, 0.85], ['Indonesia', 1.9, 0.6], ['Thailand', 1.2, 0.75], ['United Arab Emirates', 0.9, 1.45], ['Japan', 1.5, 1.35]];
    const goals = [L('Sales', 'Penjualan'), L('Awareness', 'Pengenalan'), L('App installs', 'Pemasangan aplikasi')];
    const campaigns = Array.from({ length: 36 }, (_, i) => {
      const channel = names[i % names.length]!;
      const market = markets[Math.floor(i / names.length)]!;
      // Sebagian besar kampanye terus berjalan; beberapa berhenti di tengah 2026.
      const from = i % 3 === 0 ? 0 : r.int(0, 330);
      const length = i % 9 === 5 ? r.int(620, 820) : DAYS;
      const theme = [L('Everyday', 'Harian'), L('New season', 'Musim baru'), L('Gift', 'Hadiah'), L('Comeback', 'Kembali')][(i + Math.floor(i / 6)) % 4]!;
      return { id: `K${pad(i + 1, 2)}`, name: `${market[0]} ${theme} ${channel}`, channel, market, goal: channel === names[2] || channel === names[3] ? goals[1]! : goals[i % 7 === 0 ? 2 : 0]!, from, to: Math.min(DAYS - 1, from + length), budget: r.between(70, 190) * market[1] * scale[i % names.length]!, lift: r.between(0.75, 1.3) };
    });
    const daily: Array<Array<string | number>> = [];
    for (let d = 0; d < DAYS; d++) {
      const day = dayInfo(d);
      const sale = day.month === 10 && Number(day.iso.slice(8)) >= 9 && Number(day.iso.slice(8)) <= 12 ? 2.6 : day.month === 11 ? 1.35 : 1;
      for (const c of campaigns) {
        if (d < c.from || d > c.to) continue;
        const [cpm, ctr, cvr, value] = channels[c.channel]!;
        const fatigue = 1 - 0.28 * ((d - c.from) / 900);
        let spend = c.budget * sale * (0.7 + 0.5 * day.along) * r.between(0.8, 1.2) * (day.weekday === 0 || day.weekday === 6 ? 0.85 : 1);
        // Dua hari dengan anggaran salah ketik, untuk ditemukan deteksi hari yang tidak biasa.
        if ((d === 833 && c.id === 'K02') || (d === 955 && c.id === 'K01')) spend *= 14;
        const impressions = Math.round((spend / (cpm * c.market[2])) * 1000 * r.between(0.92, 1.08));
        const clicks = r.poisson(impressions * ctr * c.lift * fatigue);
        // Iklan yang belanjanya besar menghasilkan tambahan yang makin kecil.
        const conversions = r.poisson(clicks * cvr * (1.15 - 0.25 * Math.min(1, spend / 420)) * (sale > 2 ? 1.25 : 1));
        const revenue = conversions ? conversions * value * c.market[2] ** 0.5 * r.between(0.85, 1.15) : 0;
        daily.push([day.iso, c.id, c.channel, impressions, clicks, conversions, cash(spend), cash(revenue)]);
      }
    }
    // Jalur pembeli: beberapa sentuhan, lalu membeli atau tidak. Video membuka jalan, pencarian menutupnya.
    const touches: Array<Array<string | number>> = [];
    const opening = [[names[2]!, 3], [names[1]!, 3], [names[3]!, 2], [names[4]!, 1.6], [names[0]!, 1.2], [names[5]!, 0.3]] as const;
    const closing = [[names[0]!, 4], [names[5]!, 2.2], [names[1]!, 1.3], [names[4]!, 1.2], [names[3]!, 0.6], [names[2]!, 0.4]] as const;
    for (let p = 1; p <= 4200; p++) {
      const start = r.int(0, DAYS - 40);
      const steps = 1 + r.poisson(1.9);
      const path: string[] = [];
      for (let s = 0; s < steps; s++) path.push(r.weighted(s < steps / 2 ? opening : closing));
      const chance = 0.06 + path.reduce((n, c) => n + ({ [names[0]!]: 0.11, [names[1]!]: 0.05, [names[2]!]: 0.085, [names[3]!]: 0.015, [names[4]!]: 0.08, [names[5]!]: 0.09 }[c] ?? 0), 0);
      const bought = r.chance(Math.min(0.75, chance));
      const value = bought ? cash(r.between(18, 120)) : 0;
      let at = start;
      path.forEach((c, s) => {
        touches.push([`B${pad(p, 5)}`, isoDay(at), s + 1, c, bought && s === path.length - 1 ? 'true' : 'false', bought && s === path.length - 1 ? value : 0]);
        at += r.int(0, 6);
      });
    }
    return [
      { name: L('Ad results', 'Hasil iklan'), columns: [L('date', 'tanggal'), L('campaign_id', 'id_kampanye'), L('channel', 'kanal'), L('impressions', 'tayangan'), L('clicks', 'klik'), L('conversions', 'konversi'), L('spend', 'belanja_iklan'), L('sales_value', 'nilai_penjualan')], rows: daily },
      { name: L('Campaigns', 'Kampanye'), columns: [L('campaign_id', 'id_kampanye'), L('campaign_name', 'nama_kampanye'), L('market', 'negara'), L('objective', 'sasaran_kampanye')], rows: campaigns.map((c) => [c.id, c.name, c.market[0], c.goal]) },
      { name: L('Journeys', 'Jalur pembeli'), columns: [L('buyer_id', 'id_pembeli'), L('touch_date', 'tanggal_sentuhan'), L('step', 'langkah'), L('channel', 'kanal'), L('bought', 'membeli'), L('order_value', 'nilai_pesanan')], rows: touches },
    ].map((t) => ({ ...t, rows: t.rows.map((x) => x.map((v) => (typeof v === 'number' ? round(v, 2) : v))) }));
  },
};
