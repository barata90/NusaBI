import { DAYS, dayInfo, isoDay, money, pad, random, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Asuransi kesehatan: klaim, polis, dan premi bulanan per paket. */
export const claims: Starter = {
  ...starterMeta('claims'),
  build(lang) {
    const L = words(lang);
    const cash = money(lang);
    const r = random(404);
    /** Paket, premi bulanan per orang, banyaknya, pemakaian. */
    const plans: Array<[string, number, number, number]> = [[L('Basic', 'Dasar'), 62, 0.42, 0.85], [L('Plus', 'Plus'), 104, 0.34, 1], [L('Family', 'Keluarga'), 148, 0.16, 1.2], [L('Executive', 'Eksekutif'), 236, 0.08, 1.05]];
    const regions = [L('North', 'Utara'), L('South', 'Selatan'), L('East', 'Timur'), L('West', 'Barat')];
    const ages: Array<[string, number, number]> = [['0-17', 0.18, 0.7], ['18-34', 0.3, 0.75], ['35-49', 0.27, 1], ['50-64', 0.18, 1.55], ['65+', 0.07, 2.3]];
    /** Diagnosis, kelaziman, biaya rata-rata. */
    const diagnoses: Array<[string, number, number]> = [[L('Respiratory', 'Pernapasan'), 24, 190], [L('Injury', 'Cedera'), 14, 520], [L('Digestive', 'Pencernaan'), 15, 340], [L('Heart', 'Jantung'), 6, 2100], [L('Diabetes', 'Diabetes'), 10, 410], [L('Dental', 'Gigi'), 13, 150], [L('Maternity', 'Persalinan'), 6, 1750], [L('Eye', 'Mata'), 7, 260], [L('Other', 'Lainnya'), 5, 380]];
    /** Rumah sakit, wilayah, pangsa, biaya, hari proses. */
    const hospitals: Array<[string, number, number, number, number]> = [
      ['St. Anne', 0, 12, 1, 6], ['Northgate', 0, 9, 0.94, 7], ['Harbor Clinic', 0, 6, 0.88, 5], ['Riverside', 1, 12, 1.06, 8], ['Palm Medical', 1, 9, 1.38, 9],
      ['Green Cross', 1, 7, 0.95, 6], ['Eastfield', 2, 11, 1.02, 19], ['Sunrise', 2, 8, 0.9, 7], ['Lakeside', 2, 6, 1.1, 8], ['Westpoint', 3, 11, 1, 7], ['Hillcrest', 3, 8, 1.24, 16], ['City Care', 3, 7, 0.86, 5],
    ];
    const policies = Array.from({ length: 3500 }, (_, i) => {
      const plan = r.weighted(plans.map((p, k) => [k, p[2]] as const));
      const age = r.weighted(ages.map((a, k) => [k, a[1]] as const));
      return { id: `P${pad(i + 1, 5)}`, plan, age, region: r.int(0, 3), start: r.chance(0.62) ? 0 : r.int(0, DAYS - 90) };
    });
    const weights = policies.map((p) => plans[p.plan]![3] * ages[p.age]![2]);
    const total = weights.reduce((a, b) => a + b, 0);
    const list: Array<Array<string | number | null>> = [];
    for (let n = 1; n <= 18_000; n++) {
      let left = r.next() * total;
      let k = 0;
      while (k < weights.length - 1 && (left -= weights[k]!) > 0) k++;
      const policy = policies[k]!;
      const d = r.int(policy.start, DAYS - 1);
      const day = dayInfo(d);
      if (!r.chance(0.62 + 0.3 * day.along + (day.month === 0 || day.month === 11 ? 0.08 : 0))) continue;
      const winter = day.month <= 1 || day.month === 11;
      const diagnosis = r.weighted(diagnoses.map((x, i) => [x, i === 0 && winter ? x[1] * 1.8 : x[1]] as const));
      const hospital = r.weighted(hospitals.map((h) => [h, h[1] === policy.region ? h[2] : h[2] * 0.06] as const));
      const claimed = cash(diagnosis[2] * hospital[3] * Math.exp(r.normal(-0.2, 0.62)) * (1 + 0.09 * (day.along * 3)));
      const status = r.weighted([[L('Paid', 'Dibayar'), 82], [L('Partly paid', 'Dibayar sebagian'), 9], [L('Denied', 'Ditolak'), 6], [L('In review', 'Ditinjau'), d > DAYS - 45 ? 40 : 0.6]] as const);
      const share = status === L('Paid', 'Dibayar') ? r.between(0.86, 1) : status === L('Partly paid', 'Dibayar sebagian') ? r.between(0.3, 0.7) : 0;
      const days = status === L('In review', 'Ditinjau') ? null : Math.max(1, r.poisson(hospital[4] * (status === L('Denied', 'Ditolak') ? 1.7 : 1)));
      list.push([day.iso, policy.id, hospital[0], diagnosis[0], claimed, lang === 'en' ? Math.round(claimed * share * 100) / 100 : Math.round((claimed * share) / 100) * 100, status, days]);
    }
    list.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    list.forEach((x, i) => x.unshift(`K${pad(i + 1, 6)}`));
    const premiums: Array<Array<string | number>> = [];
    for (let m = 0; m < 36; m++) {
      const first = new Date(Date.UTC(2024, m, 1));
      const at = Math.round((first.getTime() - Date.UTC(2024, 0, 1)) / 86_400_000);
      plans.forEach((p, k) =>
        regions.forEach((region, g) => {
          const members = policies.filter((x) => x.plan === k && x.region === g && x.start <= at).length;
          premiums.push([isoDay(at), p[0], region, members, cash(members * p[1] * (1 + 0.05 * Math.floor(m / 12)), 0)]);
        }),
      );
    }
    return [
      { name: L('Claims', 'Klaim'), columns: [L('claim_id', 'id_klaim'), L('claim_date', 'tanggal_klaim'), L('policy_id', 'id_polis'), L('hospital', 'rumah_sakit'), L('diagnosis', 'diagnosis'), L('amount_claimed', 'nilai_diajukan'), L('claims_paid', 'klaim_dibayar'), L('claim_status', 'status_klaim'), L('processing_days', 'hari_proses')], rows: list },
      { name: L('Policies', 'Polis'), columns: [L('policy_id', 'id_polis'), L('plan_type', 'paket'), L('region', 'wilayah'), L('age_group', 'kelompok_umur'), L('start_date', 'tanggal_mulai')], rows: policies.map((p) => [p.id, plans[p.plan]![0], regions[p.region]!, ages[p.age]![0], isoDay(p.start)]) },
      { name: L('Premiums', 'Premi'), columns: [L('month_start', 'awal_bulan'), L('plan_type', 'paket'), L('region', 'wilayah'), L('members', 'peserta'), L('premium', 'premi')], rows: premiums },
      { name: L('Plans', 'Paket'), columns: [L('plan_type', 'paket'), L('monthly_price', 'harga_bulanan')], rows: plans.map((p) => [p[0], cash(p[1])]) },
    ];
  },
};
