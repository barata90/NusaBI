import { DAYS, dayInfo, isoDay, pad, random, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Keselamatan kerja: setiap insiden, dan jam kerja serta laporan nyaris celaka per bulan dan lokasi. */
export const safety: Starter = {
  ...starterMeta('safety'),
  build(lang) {
    const L = words(lang);
    const r = random(1907);
    /** Lokasi, orang, risiko dasar, mulai program pelatihan (hari ke-), budaya melapor. */
    const sites: Array<[string, number, number, number, number]> = [
      [L('Doha yard', 'Galangan Doha'), 420, 1, 430, 1.25],
      [L('Jubail plant', 'Pabrik Jubail'), 610, 1.25, 620, 0.9],
      [L('Batam yard', 'Galangan Batam'), 530, 1.5, 560, 0.8],
      [L('Penang plant', 'Pabrik Penang'), 380, 0.7, 380, 1.5],
      [L('Calgary warehouse', 'Gudang Calgary'), 240, 0.85, 500, 1.1],
      [L('Aberdeen base', 'Pangkalan Aberdeen'), 290, 0.95, 460, 1.3],
    ];
    const causes: Array<[string, number]> = [[L('Slip or trip', 'Terpeleset atau tersandung'), 26], [L('Manual handling', 'Angkat manual'), 22], [L('Hand tools', 'Perkakas tangan'), 17], [L('Falling object', 'Benda jatuh'), 12], [L('Moving machinery', 'Mesin bergerak'), 9], [L('Vehicle', 'Kendaraan'), 7], [L('Chemical', 'Bahan kimia'), 7]];
    const parts = [L('Hand', 'Tangan'), L('Back', 'Punggung'), L('Foot', 'Kaki'), L('Head', 'Kepala'), L('Arm', 'Lengan'), L('Eye', 'Mata')];
    const incidents: Array<Array<string | number>> = [];
    const monthly: Array<Array<string | number>> = [];
    const perMonth = new Map<string, { hours: number; near: number; training: number }>();
    for (let d = 0; d < DAYS; d++) {
      const day = dayInfo(d);
      sites.forEach((s) => {
        const trained = d > s[3] ? 1 - Math.min(0.48, (d - s[3]) / 900) : 1;
        const people = s[1] * (day.weekday === 5 ? 0.45 : 1) * (1 + 0.12 * day.along);
        const hours = people * 8.6;
        const key = `${day.iso.slice(0, 7)}|${s[0]}`;
        const m = perMonth.get(key) ?? { hours: 0, near: 0, training: 0 };
        m.hours += hours;
        m.near += r.poisson((people / 420) * 0.42 * s[4] * (d > s[3] ? 1.6 : 1));
        m.training += d > s[3] ? people * 0.021 : people * 0.008;
        perMonth.set(key, m);
        const heat = day.month >= 5 && day.month <= 8 && (s[0] === sites[0]![0] || s[0] === sites[1]![0]) ? 1.35 : 1;
        const count = r.poisson((hours / 200_000) * 5.4 * s[2] * trained * heat);
        for (let k = 0; k < count; k++) {
          const severity = r.weighted([[L('First aid', 'Pertolongan pertama'), 50], [L('Medical treatment', 'Perawatan medis'), 29], [L('Restricted work', 'Kerja terbatas'), 12], [L('Lost time', 'Hari kerja hilang'), 9]] as const);
          const lost = severity === L('Lost time', 'Hari kerja hilang');
          const recordable = severity !== L('First aid', 'Pertolongan pertama');
          incidents.push([day.iso, s[0], severity, r.weighted(causes), r.pick(parts), recordable ? 'true' : 'false', lost ? 'true' : 'false', lost ? 1 + r.poisson(9) : 0, r.weighted([[L('Employee', 'Pegawai'), 6], [L('Contractor', 'Kontraktor'), 4]] as const)]);
        }
      });
    }
    for (const [key, m] of perMonth) {
      const [month, site] = key.split('|') as [string, string];
      monthly.push([`${month}-01`, site, Math.round(m.hours), m.near, Math.round(m.training)]);
    }
    incidents.forEach((x, i) => x.unshift(`I${pad(i + 1, 4)}`));
    return [
      { name: L('Incidents', 'Insiden'), columns: [L('incident_id', 'id_insiden'), L('incident_date', 'tanggal'), L('site', 'lokasi'), L('severity', 'keparahan'), L('cause', 'penyebab'), L('body_part', 'bagian_tubuh'), 'recordable', L('lost_time', 'lost_time'), L('lost_days', 'hari_hilang'), L('worker_type', 'jenis_pekerja')], rows: incidents },
      { name: L('Site months', 'Bulan lokasi'), columns: [L('month_start', 'awal_bulan'), L('site', 'lokasi'), L('hours_worked', 'jam_kerja'), L('near_miss_reports', 'laporan_nyaris_celaka'), L('training_hours', 'jam_pelatihan')], rows: monthly },
      { name: L('Sites', 'Lokasi'), columns: [L('site', 'lokasi'), L('headcount', 'jumlah_orang'), L('training_since', 'pelatihan_sejak')], rows: sites.map((s) => [s[0], s[1], isoDay(s[3])]) },
    ];
  },
};
