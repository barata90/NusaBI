import { DAYS, dayInfo, money, pad, random, round, words, type Starter } from './kit';
import { starterMeta } from './list';

/** Pelayaran peti kemas: setiap pelayaran, kapal, rute, serta permintaan dan biaya angkut antarpelabuhan. */
export const shipping: Starter = {
  ...starterMeta('shipping'),
  build(lang) {
    const L = words(lang);
    const cash = money(lang);
    const r = random(3131);
    /** Rute, asal, tujuan, mil laut, tarif per TEU, permintaan, gangguan. */
    const routes: Array<[string, string, string, number, number, number, number]> = [
      ['SUB-MAK', 'Surabaya', 'Makassar', 430, 310, 0.86, 1],
      ['SUB-BPN', 'Surabaya', 'Balikpapan', 470, 335, 0.83, 1],
      ['JKT-MDN', 'Jakarta', 'Medan', 870, 420, 0.79, 1.1],
      ['JKT-PNK', 'Jakarta', 'Pontianak', 420, 300, 0.74, 1],
      ['SUB-AMQ', 'Surabaya', 'Ambon', 960, 610, 0.68, 1.7],
      ['SUB-SOQ', 'Surabaya', 'Sorong', 1290, 760, 0.64, 1.9],
      ['MAK-BIT', 'Makassar', 'Bitung', 590, 400, 0.7, 1.2],
      ['JKT-BTH', 'Jakarta', 'Batam', 530, 290, 0.88, 0.9],
      ['SUB-KOE', 'Surabaya', 'Kupang', 690, 480, 0.66, 1.4],
    ];
    const names = ['Arjuna', 'Bima', 'Cendana', 'Dewata', 'Elang Laut', 'Flores', 'Garuda Bahari', 'Halmahera', 'Intan', 'Jaya Samudra', 'Kartika', 'Larantuka', 'Mahakam', 'Nusantara'];
    const ships = names.map((n, i) => ({ name: n, capacity: [620, 420, 1040, 620, 830, 420, 1040, 620, 420, 830, 1040, 420, 620, 830][i]!, built: [2008, 2003, 2017, 2011, 2014, 1999, 2019, 2006, 2001, 2012, 2018, 1998, 2009, 2015][i]! }));
    const voyages: Array<Array<string | number | null>> = [];
    ships.forEach((ship, k) => {
      let d = r.int(0, 3);
      let home = k % routes.length;
      while (d < DAYS) {
        const day = dayInfo(d);
        if (r.chance(0.12)) home = r.int(0, routes.length - 1);
        const route = routes[home]!;
        const monsoon = [0, 1, 11].includes(day.month) ? 1.6 : 1;
        const age = 2026 - ship.built;
        const cargo = Math.round(Math.min(1, Math.max(0.25, r.normal(route[5] * (0.95 + 0.1 * day.along) * (day.month === 11 || day.month === 2 ? 1.07 : 1) * (ship.capacity > 900 ? 0.94 : 1.02), 0.09))) * ship.capacity);
        const late = Math.max(0, r.normal(1.6 * route[6] * monsoon * (1 + Math.max(0, age - 15) * 0.05), 4.2) + (r.chance(0.05 * route[6]) ? r.between(14, 52) : 0));
        const days = route[3] / 260 + 1.4;
        voyages.push([day.iso, ship.name, route[0], ship.capacity, cargo, cash(cargo * route[4] * (1 + 0.04 * day.along * 3) * r.between(0.95, 1.05), 0), round(days * (ship.capacity / 62) * (1 + Math.max(0, age - 10) * 0.012) * r.between(0.92, 1.08), 1), round(late, 1), late <= 4 ? 'true' : 'false']);
        d += Math.max(2, Math.round(days * 1.1 + late / 24 + r.between(0.2, 1)));
      }
    });
    voyages.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
    voyages.forEach((x, i) => x.unshift(`V${pad(i + 1, 5)}`));
    const supply = ['Surabaya', 'Jakarta', 'Makassar'];
    const demand = ['Medan', 'Pontianak', 'Balikpapan', 'Ambon', 'Kupang', 'Bitung'];
    const miles: Record<string, number[]> = { Surabaya: [1240, 640, 470, 960, 690, 1010], Jakarta: [870, 420, 760, 1360, 1080, 1390], Makassar: [1580, 720, 330, 560, 460, 590] };
    return [
      { name: L('Voyages', 'Pelayaran'), columns: [L('voyage_id', 'id_pelayaran'), L('departure_date', 'tanggal_berangkat'), L('vessel', 'kapal'), L('route', 'rute'), L('capacity_teu', 'kapasitas_teu'), L('cargo_teu', 'muatan_teu'), L('revenue', 'pendapatan'), L('fuel_tonnes', 'bahan_bakar_ton'), L('delay_hours', 'jam_terlambat'), L('on_time', 'tepat_waktu')], rows: voyages },
      { name: L('Vessels', 'Kapal'), columns: [L('vessel', 'kapal'), L('built_year', 'tahun_dibuat'), L('size_class', 'kelas_ukuran')], rows: ships.map((s) => [s.name, s.built, s.capacity >= 1000 ? L('Large', 'Besar') : s.capacity >= 600 ? L('Medium', 'Sedang') : L('Small', 'Kecil')]) },
      { name: L('Routes', 'Rute'), columns: [L('route', 'rute'), L('origin_port', 'pelabuhan_asal'), L('destination_port', 'pelabuhan_tujuan'), L('distance_nm', 'jarak_mil_laut')], rows: routes.map((x) => [x[0], x[1], x[2], x[3]]) },
      { name: L('Transport plan', 'Rencana angkut'), columns: [L('from_port', 'dari_pelabuhan'), L('to_port', 'ke_pelabuhan'), L('available_teu', 'tersedia_teu'), L('needed_teu', 'dibutuhkan_teu'), L('cost_per_teu', 'biaya_per_teu')], rows: supply.flatMap((s, i) => demand.map((t, j) => [s, t, [5200, 4300, 2600][i]!, [2300, 1500, 2700, 1650, 1400, 1550][j]!, cash(70 + miles[s]![j]! * 0.31)])) },
    ];
  },
};
