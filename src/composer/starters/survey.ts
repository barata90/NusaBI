import { DAYS, dayInfo, pad, random, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Riset pasar: satu baris satu responden, dengan jawaban 1–5, kepuasan, dan lama mengisi. */
export const survey: Starter = {
  ...starterMeta('survey'),
  build(lang) {
    const L = words(lang);
    const r = random(2468);
    const countries: Array<[string, number, number]> = [['Indonesia', 0.34, 0.1], ['United Arab Emirates', 0.22, 0.25], ['Saudi Arabia', 0.24, -0.15], ['Malaysia', 0.2, 0]];
    const brands: Array<[string, number, number]> = [['Aruna', 0.34, 0.35], ['Kinova', 0.27, 0], ['Selaras', 0.21, -0.2], ['Meridian', 0.18, -0.1]];
    const ages: Array<[string, number]> = [['18-24', 0.26], ['25-34', 0.34], ['35-44', 0.22], ['45-54', 0.12], ['55+', 0.06]];
    const five = (v: number) => Math.min(5, Math.max(1, Math.round(v)));
    const rows: Array<Array<string | number>> = [];
    for (let i = 1; i <= 4800; i++) {
      const d = Math.min(DAYS - 1, 731 + Math.floor((i / 4800) * 364));
      const day = dayInfo(d);
      const country = r.weighted(countries.map((c) => [c, c[1]] as const));
      const brand = r.weighted(brands.map((b) => [b, b[1] * (b[0] === 'Aruna' && country[0] === 'Indonesia' ? 1.5 : 1)] as const));
      const gender = r.chance(0.5) ? L('Women', 'Perempuan') : L('Men', 'Laki-laki');
      const age = r.weighted(ages);
      const mood = r.normal(0, 0.55) + country[2] + brand[2];
      const later = (d - 731) / 364;
      const service = five(r.normal(3.5 + mood + 0.35 * later, 0.75));
      const speed = five(r.normal(3.3 + mood * 0.8 + 0.5 * later, 0.8));
      const price = five(r.normal(3.1 + mood * 0.5, 0.9));
      const quality = five(r.normal(3.8 + mood * 0.9, 0.7));
      const range = five(r.normal(3.6 + mood * 0.4, 0.9));
      const app = five(r.normal(3.2 + mood * 0.6 + (age === '55+' ? -0.5 : 0), 0.9));
      let satisfaction = Math.min(10, Math.max(1, Math.round(r.normal(0.9 + 0.85 * service + 0.55 * speed + 0.42 * quality + 0.2 * price + 0.12 * app - 0.1, 0.75))));
      let recommend = Math.min(10, Math.max(0, Math.round(r.normal(satisfaction - 0.4 + (gender === L('Women', 'Perempuan') ? 0.2 : 0), 1))));
      let ratings = [service, speed, price, quality, range, app];
      let seconds = Math.round(Math.exp(r.normal(5.75, 0.32)));
      // Sebagian kecil responden mengisi asal: terlalu cepat, atau jawaban yang sama terus.
      if (r.chance(0.045)) {
        const same = r.int(1, 5);
        ratings = r.chance(0.6) ? ratings.map(() => same) : ratings.map(() => r.int(1, 5));
        seconds = r.int(28, 95);
        satisfaction = r.int(1, 10);
        recommend = r.int(0, 10);
      }
      rows.push([`N${pad(i, 5)}`, day.iso, country[0], gender, age, brand[0], satisfaction, recommend, ...ratings, seconds]);
    }
    return [{ name: L('Interviews', 'Wawancara'), columns: [L('respondent_id', 'id_responden'), L('interview_date', 'tanggal'), L('country', 'negara'), L('gender', 'jenis_kelamin'), L('age_group', 'kelompok_umur'), L('brand', 'merek'), L('satisfaction', 'kepuasan'), L('recommend_score', 'skor_rekomendasi'), L('rating_service', 'nilai_pelayanan'), L('rating_speed', 'nilai_kecepatan'), L('rating_price', 'nilai_harga'), L('rating_quality', 'nilai_mutu'), L('rating_range', 'nilai_pilihan_produk'), L('rating_app', 'nilai_aplikasi'), L('seconds_to_finish', 'detik_mengisi')], rows }];
  },
};
