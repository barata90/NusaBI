import { DAYS, dayInfo, money, pad, random, round, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Pemeliharaan: pembacaan sensor mingguan setiap pompa dan kompresor, serta perintah kerja perbaikannya. */
export const equipment: Starter = {
  ...starterMeta('equipment'),
  build(lang) {
    const L = words(lang);
    const cash = money(lang);
    const r = random(77);
    const plants = [L('Plant North', 'Pabrik Utara'), L('Plant East', 'Pabrik Timur'), L('Jetty', 'Dermaga'), L('Terminal', 'Terminal')];
    const kinds: Array<[string, number, number]> = [[L('Pump', 'Pompa'), 1, 1], [L('Compressor', 'Kompresor'), 1.5, 2.4], [L('Fan', 'Kipas'), 0.6, 0.6]];
    const modes: Array<[string, number]> = [[L('Bearing', 'Bantalan'), 34], [L('Seal leak', 'Segel bocor'), 27], [L('Motor', 'Motor'), 14], [L('Blockage', 'Tersumbat'), 13], [L('Alignment', 'Kelurusan'), 12]];
    const units = Array.from({ length: 60 }, (_, i) => {
      const kind = kinds[i % 5 < 3 ? 0 : i % 5 === 3 ? 1 : 2]!;
      return { id: `E${pad(i + 1, 3)}`, kind, plant: plants[i % 4]!, installed: 2006 + ((i * 7) % 18), wear: r.between(0.05, 0.5), frail: r.between(0.6, 1.5) * (i % 4 === 2 ? 1.35 : 1) };
    });
    const readings: Array<Array<string | number>> = [];
    const repairs: Array<Array<string | number>> = [];
    for (const u of units) {
      let wear = u.wear;
      let hours = 0;
      const mine: Array<{ d: number; row: Array<string | number> }> = [];
      const failedAt: number[] = [];
      for (let d = r.int(0, 6); d < DAYS; d += 7) {
        const day = dayInfo(d);
        const run = Math.round(r.between(118, 166));
        hours += run;
        // Keausan tumbuh makin cepat; getaran dan suhu mengikutinya beberapa pekan sebelum rusak.
        wear += 0.0125 * u.frail * (1 + wear) * r.between(0.5, 1.6);
        const vibration = 2.1 + 3.4 * wear ** 2.2 + r.normal(0, 0.32);
        const temperature = 58 + 9 * wear ** 1.8 + (day.month >= 5 && day.month <= 8 ? 4 : 0) + r.normal(0, 2.4);
        const pressure = 6.4 - 0.55 * wear + r.normal(0, 0.28);
        mine.push({ d, row: [day.iso, u.id, run, round(Math.max(0.6, vibration), 2), round(temperature, 1), round(pressure, 2)] });
        if (r.chance(Math.min(0.9, 0.0016 + 0.05 * Math.max(0, wear - 0.75) ** 2.1))) {
          failedAt.push(d);
          const mode = vibration > 7 && r.chance(0.55) ? modes[0]![0] : r.weighted(modes);
          const repair = Math.max(1, r.normal(9 * u.kind[2] ** 0.5, 4));
          repairs.push([day.iso, u.id, mode, hours, round(repair, 1), cash((420 + repair * 95) * u.kind[2] * r.between(0.8, 1.4), 0)]);
          wear = r.between(0.02, 0.2);
          hours = 0;
        } else if (r.chance(0.011)) wear *= 0.45;
      }
      for (const x of mine) readings.push([...x.row, failedAt.some((f) => f >= x.d && f - x.d <= 30) ? 'true' : 'false']);
    }
    readings.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
    repairs.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    repairs.forEach((x, i) => x.unshift(`W${pad(i + 1, 4)}`));
    return [
      { name: L('Sensor readings', 'Pembacaan sensor'), columns: [L('reading_date', 'tanggal'), L('machine_id', 'id_mesin'), L('running_hours', 'jam_jalan'), L('vibration_mm_s', 'getaran_mm_s'), L('temperature_c', 'suhu_c'), L('pressure_bar', 'tekanan_bar'), L('failed_next_month', 'rusak_bulan_depan')], rows: readings },
      { name: L('Repairs', 'Perbaikan'), columns: [L('work_order', 'perintah_kerja'), L('failure_date', 'tanggal_rusak'), L('machine_id', 'id_mesin'), L('failure_mode', 'jenis_kerusakan'), L('hours_since_last_repair', 'jam_sejak_perbaikan_terakhir'), L('repair_hours', 'jam_perbaikan'), L('repair_cost', 'biaya_perbaikan')], rows: repairs },
      { name: L('Equipment', 'Peralatan'), columns: [L('machine_id', 'id_mesin'), L('machine_type', 'jenis_mesin'), L('plant', 'pabrik'), L('installed_year', 'tahun_dipasang')], rows: units.map((u) => [u.id, u.kind[0], u.plant, u.installed]) },
    ];
  },
};
