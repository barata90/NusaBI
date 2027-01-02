import { DAYS, dayInfo, random, round, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Pabrik: hasil per mesin per sif, henti mesin beserta penyebabnya, dan daftar mesin. */
export const factory: Starter = {
  ...starterMeta('factory'),
  build(lang) {
    const L = words(lang);
    const r = random(88);
    const lines = [L('Line A', 'Lini A'), L('Line B', 'Lini B'), L('Line C', 'Lini C')];
    /** Mesin, lini, laju ideal per menit, henti rata-rata, cacat rata-rata. */
    const machines: Array<[string, string, number, number, number]> = [
      [L('Filler 1', 'Pengisi 1'), lines[0]!, 62, 31, 0.011],
      [L('Filler 2', 'Pengisi 2'), lines[0]!, 62, 36, 0.013],
      [L('Capper 1', 'Penutup 1'), lines[0]!, 64, 24, 0.009],
      [L('Press 1', 'Pres 1'), lines[1]!, 40, 44, 0.021],
      [L('Press 2', 'Pres 2'), lines[1]!, 40, 52, 0.019],
      [L('Welder 1', 'Las 1'), lines[2]!, 21, 47, 0.026],
      [L('Welder 2', 'Las 2'), lines[2]!, 21, 40, 0.022],
      [L('Packer 1', 'Pengemas 1'), lines[2]!, 70, 28, 0.007],
    ];
    const shifts = [L('Morning', 'Pagi'), L('Afternoon', 'Siang'), L('Night', 'Malam')];
    const reasons: Array<[string, number]> = [[L('Changeover', 'Ganti produk'), 30], [L('Waiting for material', 'Menunggu bahan'), 21], [L('Jam', 'Macet'), 18], [L('Breakdown', 'Rusak'), 12], [L('Cleaning', 'Pembersihan'), 9], [L('Quality check', 'Pemeriksaan mutu'), 6], [L('No operator', 'Tanpa operator'), 4]];
    const production: Array<Array<string | number>> = [];
    const stops: Array<Array<string | number>> = [];
    for (let d = 366; d < DAYS; d++) {
      const day = dayInfo(d);
      if (day.weekday === 0) continue;
      const better = (d - 366) / (DAYS - 366);
      machines.forEach((m, k) => {
        shifts.forEach((shift, s) => {
          if (day.weekday === 6 && s === 2) return;
          const planned = 450;
          // Malam lebih sering berhenti; pres 2 memburuk mulai pertengahan 2026 sampai pisaunya diganti.
          const worn = k === 4 && day.year === 2026 && day.month >= 4 && day.month <= 7 ? 1.9 : 1;
          const down = Math.min(planned * 0.8, Math.max(0, r.normal(m[3] * (s === 2 ? 1.35 : 1) * worn * (1.12 - 0.3 * better), m[3] * 0.34)) + (r.chance(0.025) ? r.between(60, 190) : 0));
          const ideal = Math.round((planned - down) * m[2]);
          const output = Math.round(ideal * Math.min(0.99, Math.max(0.6, r.normal(0.88 + 0.05 * better - (s === 2 ? 0.025 : 0), 0.035))));
          const rate = m[4] * (s === 2 ? 1.55 : 1) * worn ** 1.2 * r.between(0.65, 1.45) * (1.1 - 0.2 * better);
          const defects = Math.min(output, r.poisson(output * rate));
          production.push([day.iso, shift, m[1], m[0], planned, Math.round(down), ideal, output, defects]);
          let left = Math.round(down);
          while (left > 0) {
            const minutes = left < 9 ? left : Math.min(left, r.int(6, 46));
            stops.push([day.iso, shift, m[0], worn > 1 && r.chance(0.5) ? reasons[3]![0] : r.weighted(reasons), minutes]);
            left -= minutes;
          }
        });
      });
    }
    return [
      { name: L('Production', 'Produksi'), columns: [L('production_date', 'tanggal'), L('shift', 'sif'), L('line', 'lini'), L('machine', 'mesin'), L('planned_minutes', 'menit_terencana'), L('downtime_minutes', 'menit_henti'), L('ideal_output', 'hasil_ideal'), L('output', 'hasil_produksi'), L('defects', 'produk_cacat')], rows: production },
      { name: L('Stops', 'Henti mesin'), columns: [L('stop_date', 'tanggal_henti'), L('shift', 'sif'), L('machine', 'mesin'), L('stop_reason', 'sebab_henti'), L('stopped_minutes', 'lama_henti_menit')], rows: stops },
      { name: L('Machines', 'Mesin'), columns: [L('machine', 'mesin'), L('ideal_rate_per_minute', 'laju_ideal_per_menit'), L('installed_year', 'tahun_dipasang')], rows: machines.map((m, i) => [m[0], m[2], 2012 + ((i * 3) % 11)]) },
    ].map((t) => ({ ...t, rows: t.rows.map((x) => x.map((v) => (typeof v === 'number' ? round(v, 3) : v))) }));
  },
};
