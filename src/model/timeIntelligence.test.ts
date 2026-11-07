import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { TI_MODEL, TI_MODEL_FACT_DATE, TI_SQL } from '../test/timeFixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';
import type { ModelSnapshot } from './types';

/**
 * Time intelligence: setiap angka dibandingkan dengan hitungan manual atas fixture
 * (lihat src/test/timeFixtures.ts untuk total bulanan). Termasuk tahun kabisat, awal/akhir
 * data, total/subtotal, tabel tanggal yang difilter sebagian, dan tahun fiskal.
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of TI_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const K = {
  tahun: { tableId: 'kal', column: 'tahun' } as FieldTarget,
  kuartal: { tableId: 'kal', column: 'kuartal' } as FieldTarget,
  bulan: { tableId: 'kal', column: 'bulan' } as FieldTarget,
  tanggal: { tableId: 'kal', column: 'tanggal' } as FieldTarget,
  hTahun: { tableId: 'kal', column: 'tanggal', datePart: 'year' } as FieldTarget,
  hBulan: { tableId: 'kal', column: 'tanggal', datePart: 'month' } as FieldTarget,
  toko: { tableId: 'toko', column: 'id_toko' } as FieldTarget,
  pjTahun: { tableId: 'pj', column: 'tanggal', datePart: 'year' } as FieldTarget,
  pjBulan: { tableId: 'pj', column: 'tanggal', datePart: 'month' } as FieldTarget,
};

function run(keys: FieldTarget[], measures: string[], filters: ColumnFilter[] = [], model: ModelSnapshot = TI_MODEL): Scalar[][] {
  const compiler = new MeasureCompiler(model);
  const compiled = measures.map((m) => compiler.compile(m));
  const plan = new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters });
  return db.run(plan.sql).rows;
}

/** Nilai measure pertama per kunci (kunci digabung dengan '-'). */
function byKey(rows: Scalar[][], keyCount: number, measureIndex = 0): Record<string, Scalar> {
  return Object.fromEntries(rows.map((r) => [r.slice(0, keyCount).join('-'), r[keyCount + measureIndex]!]));
}

function total(measure: string, filters: ColumnFilter[] = [], model: ModelSnapshot = TI_MODEL): Scalar {
  return run([], [measure], filters, model)[0]![0]!;
}

const range = (target: FieldTarget, min: string, max: string): ColumnFilter => ({ target, predicate: { kind: 'range', min, max } });
const only = (target: FieldTarget, ...values: Scalar[]): ColumnFilter => ({ target, predicate: { kind: 'in', values } });

describe('TOTALYTD / TOTALQTD / TOTALMTD', () => {
  it('YTD per tahun-bulan, termasuk Februari kabisat dan pergantian tahun', () => {
    const ytd = byKey(run([K.tahun, K.bulan], ['TOTALYTD([Sales], Kalender[tanggal])']), 2);
    expect(ytd['2023-1']).toBe(100);
    expect(ytd['2023-2']).toBe(307);
    expect(ytd['2023-12']).toBe(7835);
    expect(ytd['2024-1']).toBe(1019);
    expect(ytd['2024-2']).toBe(3031);
    expect(ytd['2024-3']).toBe(6044);
    expect(ytd['2024-12']).toBe(78044);
  });

  it('total (tanpa kunci) = YTD sampai tanggal terakhir yang terlihat (tahun 2024)', () => {
    expect(total('[Sales YTD]')).toBe(78044);
  });

  it('subtotal tahun = YTD sampai akhir tahun itu', () => {
    expect(byKey(run([K.tahun], ['[Sales YTD]']), 1)).toEqual({ 2023: 7835, 2024: 78044 });
  });

  it('hierarki tanggal otomatis (Tahun → Bulan dari Kalender[tanggal]) tetap berfungsi', () => {
    const ytd = byKey(run([K.hTahun, K.hBulan], ['[Sales YTD]']), 2);
    expect(ytd['2024-2']).toBe(3031);
    expect(ytd['2023-3']).toBe(618);
  });

  it('QTD dan MTD, termasuk per hari di sekitar 29 Februari', () => {
    const qtd = byKey(run([K.tahun, K.bulan], ['TOTALQTD([Sales], Kalender[tanggal])']), 2);
    expect(qtd['2024-5']).toBe(9000);
    expect(qtd['2024-4']).toBe(4000);
    expect(qtd['2023-3']).toBe(618);
    const mtd = byKey(run([K.tanggal], ['TOTALMTD([Sales], Kalender[tanggal])'], [range(K.tanggal, '2024-02-27', '2024-03-01')]), 1);
    expect(mtd).toEqual({ '2024-02-27': 2000, '2024-02-28': 2003, '2024-02-29': 2012, '2024-03-01': 13 });
  });

  it('tahun fiskal berakhir 30 Juni', () => {
    const ytd = byKey(run([K.tahun, K.bulan], ['TOTALYTD([Sales], Kalender[tanggal], "06-30")']), 2);
    expect(ytd['2023-3']).toBe(618);
    expect(ytd['2023-6']).toBe(2118);
    expect(ytd['2023-8']).toBe(1500);
    expect(ytd['2024-3']).toBe(11761);
    // Format M/D seperti DAX menghasilkan angka yang sama.
    expect(total('TOTALYTD([Sales], Kalender[tanggal], "6/30")')).toBe(total('TOTALYTD([Sales], Kalender[tanggal], "06-30")'));
  });

  it('argumen filter TOTALYTD', () => {
    const ytd = byKey(run([K.tahun, K.bulan], ['TOTALYTD([Sales], Kalender[tanggal], Toko[id_toko] = "B")']), 2);
    expect(ytd['2024-3']).toBe(44);
  });

  it('DATESYTD sebagai filter CALCULATE sama dengan TOTALYTD', () => {
    const a = run([K.tahun, K.bulan], ['CALCULATE([Sales], DATESYTD(Kalender[tanggal]))']);
    const b = run([K.tahun, K.bulan], ['[Sales YTD]']);
    expect(a).toEqual(b);
  });
});

describe('tabel tanggal difilter sebagian', () => {
  it('YTD memakai tanggal terakhir yang terlihat; total ikut slicer', () => {
    const filters = [range(K.tanggal, '2024-01-01', '2024-02-28')];
    const ytd = byKey(run([K.tahun, K.bulan], ['[Sales YTD]'], filters), 2);
    expect(ytd).toEqual({ '2024-1': 1019, '2024-2': 3022 });
    expect(total('[Sales YTD]', filters)).toBe(3022);
  });

  it('SAMEPERIODLASTYEAR atas rentang parsial (tanpa perluasan akhir bulan)', () => {
    const filters = [range(K.tanggal, '2024-01-01', '2024-02-28')];
    expect(total('[Sales LY]', filters)).toBe(307);
  });

  it('slicer tahun pada tabel tanggal', () => {
    const filters = [only(K.tahun, 2024)];
    expect(total('[Sales YTD]', filters)).toBe(78044);
    expect(total('[Sales LY]', filters)).toBe(7835);
  });

  it('filter dimensi lain tetap berlaku', () => {
    const ytd = byKey(run([K.tahun, K.bulan], ['[Sales YTD]'], [only(K.toko, 'B')]), 2);
    expect(ytd['2024-2']).toBe(31);
    expect(ytd['2024-3']).toBe(44);
  });

  it('kunci dari dimensi lain + bulan', () => {
    const rows = run([K.toko, K.tahun, K.bulan], ['[Sales YTD]']);
    const ytd = byKey(rows, 3);
    expect(ytd['A-2024-3']).toBe(6000);
    expect(ytd['B-2024-3']).toBe(44);
    expect(ytd['B-2023-12']).toBe(35);
  });
});

describe('SAMEPERIODLASTYEAR / DATEADD / PARALLELPERIOD', () => {
  it('SAMEPERIODLASTYEAR per bulan: awal data BLANK, Februari kabisat ↔ non-kabisat', () => {
    const ly = byKey(run([K.tahun, K.bulan], ['[Sales]', '[Sales LY]']), 2, 1);
    expect(ly['2023-1']).toBeNull();
    expect(ly['2024-2']).toBe(207);
    expect(ly['2024-3']).toBe(311);
    expect(ly['2024-12']).toBe(1217);
  });

  it('SAMEPERIODLASTYEAR total = semua tanggal digeser satu tahun (2023)', () => {
    expect(total('[Sales LY]')).toBe(7835);
  });

  it('per hari: 29 Feb 2024 → 28 Feb 2023', () => {
    const ly = byKey(run([K.tanggal], ['[Sales LY]'], [range(K.tanggal, '2024-02-28', '2024-02-29')]), 1);
    expect(ly).toEqual({ '2024-02-28': 7, '2024-02-29': 7 });
  });

  it('DATEADD +1 tahun: Februari penuh diperluas ke 29 Feb; satu hari 28 Feb tidak', () => {
    const next = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], DATEADD(Kalender[tanggal], 1, YEAR))']), 2);
    expect(next['2023-2']).toBe(2012);
    expect(next['2024-1']).toBeUndefined();
    const day = run([], ['CALCULATE([Sales], DATEADD(Kalender[tanggal], 1, YEAR))'], [only(K.tanggal, '2023-02-28')]);
    expect(day[0]![0]).toBe(3);
  });

  it('DATEADD -1 bulan: tanggal 29–31 Maret dijepit ke 29 Februari', () => {
    const prev = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], DATEADD(Kalender[tanggal], -1, MONTH))']), 2);
    expect(prev['2024-3']).toBe(2012);
    expect(prev['2024-1']).toBe(1217);
    expect(prev['2023-1']).toBeUndefined();
  });

  it('DATEADD +1 bulan dengan perluasan akhir bulan (Feb → Maret penuh)', () => {
    expect(total('CALCULATE([Sales], DATEADD(Kalender[tanggal], 1, MONTH))', [only(K.bulan, 2), only(K.tahun, 2024)])).toBe(3013);
    // Contoh dokumentasi DAX: 27–28 Feb 2023 + 1 bulan = 27–31 Maret 2023.
    expect(total('COUNTROWS(DATEADD(Kalender[tanggal], 1, MONTH))', [range(K.tanggal, '2023-02-27', '2023-02-28')])).toBe(5);
    expect(total('COUNTROWS(DATEADD(Kalender[tanggal], 1, MONTH))', [only(K.tanggal, '2023-02-27')])).toBe(1);
  });

  it('DATEADD per kuartal dan per hari', () => {
    expect(byKey(run([K.tahun, K.kuartal], ['CALCULATE([Sales], DATEADD(Kalender[tanggal], -1, QUARTER))']), 2)['2024-2']).toBe(6044);
    expect(total('CALCULATE([Sales], DATEADD(Kalender[tanggal], -7, DAY))', [only(K.tanggal, '2024-03-07')])).toBe(9);
  });

  it('DATEADD atas pilihan tidak kontinu menggeser setiap tanggal', () => {
    expect(total('[Sales LY]', [only(K.tahun, 2024), only(K.bulan, 1, 3)])).toBe(411);
  });

  it('PARALLELPERIOD selalu mengembalikan periode penuh', () => {
    const pp = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], PARALLELPERIOD(Kalender[tanggal], -1, YEAR))']), 2);
    expect(pp['2024-3']).toBe(7835);
    expect(total('CALCULATE([Sales], PARALLELPERIOD(Kalender[tanggal], -1, MONTH))', [only(K.tanggal, '2024-03-10')])).toBe(2012);
    expect(byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], PARALLELPERIOD(Kalender[tanggal], -1, QUARTER))']), 2)['2024-5']).toBe(6044);
  });
});

describe('PREVIOUSDAY / PREVIOUSMONTH / PREVIOUSQUARTER / PREVIOUSYEAR', () => {
  it('berdasarkan tanggal pertama di konteks', () => {
    const pm = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], PREVIOUSMONTH(Kalender[tanggal]))']), 2);
    expect(pm['2024-3']).toBe(2012);
    expect(pm['2024-1']).toBe(1217);
    expect(total('CALCULATE([Sales], PREVIOUSDAY(Kalender[tanggal]))', [only(K.tanggal, '2024-03-01')])).toBe(9);
    expect(byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], PREVIOUSQUARTER(Kalender[tanggal]))']), 2)['2024-4']).toBe(6044);
    expect(byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], PREVIOUSYEAR(Kalender[tanggal]))']), 2)['2024-6']).toBe(7835);
  });

  it('total: tanggal pertama 2023-01-01 sehingga periode sebelumnya di luar data (BLANK)', () => {
    expect(total('CALCULATE([Sales], PREVIOUSMONTH(Kalender[tanggal]))')).toBeNull();
    expect(total('CALCULATE([Sales], PREVIOUSYEAR(Kalender[tanggal]))')).toBeNull();
  });

  it('PREVIOUSYEAR dengan tahun fiskal', () => {
    // Juli 2024 termasuk tahun fiskal Jul 2024–Jun 2025; tahun fiskal sebelumnya Jul 2023–Jun 2024.
    expect(total('CALCULATE([Sales], PREVIOUSYEAR(Kalender[tanggal], "06-30"))', [only(K.tahun, 2024), only(K.bulan, 7)])).toBe(
      700 + 800 + 900 + 1000 + 1100 + 1217 + 1019 + 2012 + 3013 + 4000 + 5000 + 6000,
    );
  });
});

describe('DATESBETWEEN / DATESINPERIOD / FIRSTDATE / LASTDATE', () => {
  it('DATESBETWEEN konstanta (sama di setiap baris) dan batas BLANK', () => {
    const rows = byKey(run([K.tahun], ['CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], DATE(2024, 2, 1), DATE(2024, 2, 29)))']), 1);
    expect(rows).toEqual({ 2023: 2012, 2024: 2012 });
    expect(total('CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], BLANK(), DATE(2023, 1, 31)))')).toBe(100);
    expect(total('CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], DATE(2024, 12, 1), BLANK()))')).toBe(12000);
  });

  it('DATESBETWEEN dengan batas dari konteks = YTD', () => {
    const expr = 'CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], DATE(YEAR(MAX(Kalender[tanggal])), 1, 1), LASTDATE(Kalender[tanggal])))';
    expect(run([K.tahun, K.bulan], [expr])).toEqual(run([K.tahun, K.bulan], ['[Sales YTD]']));
  });

  it('DATESINPERIOD mundur 3 bulan dari tanggal terakhir; awal data hanya sebagian', () => {
    const win = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], DATESINPERIOD(Kalender[tanggal], MAX(Kalender[tanggal]), -3, MONTH))']), 2);
    expect(win['2024-3']).toBe(6044);
    expect(win['2023-2']).toBe(307);
    expect(win['2024-5']).toBe(12013);
    expect(total('CALCULATE([Sales], DATESINPERIOD(Kalender[tanggal], DATE(2024, 1, 1), 2, MONTH))')).toBe(3031);
    expect(total('CALCULATE([Sales], DATESINPERIOD(Kalender[tanggal], DATE(2024, 3, 1), -1, DAY))')).toBe(13);
  });

  it('FIRSTDATE/LASTDATE sebagai nilai dan sebagai filter (saldo akhir)', () => {
    const last = byKey(run([K.tahun, K.bulan], ['LASTDATE(Kalender[tanggal])']), 2);
    expect(last['2024-2']).toBe('2024-02-29');
    expect(last['2023-2']).toBe('2023-02-28');
    expect(total('FIRSTDATE(Kalender[tanggal])')).toBe('2023-01-01');
    const closing = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], LASTDATE(Kalender[tanggal]))']), 2);
    expect(closing).toEqual({ '2023-2': 7, '2023-3': 11, '2023-12': 17, '2024-2': 9 });
    expect(byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], FIRSTDATE(Kalender[tanggal]))']), 2)).toEqual({ '2024-1': 19, '2024-3': 13 });
  });

  it('LASTDATE/FIRSTDATE atas himpunan turunan dan COUNTROWS himpunan', () => {
    const rows = run([K.tahun, K.bulan], ['FIRSTDATE(SAMEPERIODLASTYEAR(Kalender[tanggal]))', 'COUNTROWS(DATESYTD(Kalender[tanggal]))'], [only(K.tahun, 2024)]);
    const firstLy = byKey(rows, 2, 0);
    const days = byKey(rows, 2, 1);
    expect(firstLy['2024-3']).toBe('2023-03-01');
    expect(days['2024-3']).toBe(91);
    expect(days['2024-12']).toBe(366);
  });
});

describe('fungsi bertingkat dan interaksi dengan CALCULATE', () => {
  it('YTD tahun lalu: CALCULATE([Sales YTD], SAMEPERIODLASTYEAR(...))', () => {
    const rows = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales YTD], SAMEPERIODLASTYEAR(Kalender[tanggal]))']), 2);
    expect(rows['2024-3']).toBe(618);
    expect(rows['2024-12']).toBe(7835);
    expect(rows['2023-12']).toBeUndefined();
    expect(run([K.tahun, K.bulan], ['CALCULATE([Sales], DATESYTD(SAMEPERIODLASTYEAR(Kalender[tanggal])))'])).toEqual(
      run([K.tahun, K.bulan], ['CALCULATE([Sales YTD], SAMEPERIODLASTYEAR(Kalender[tanggal]))']),
    );
  });

  it('filter CALCULATE luar pada tabel tanggal menjadi konteks YTD', () => {
    const rows = byKey(run([K.bulan], ['CALCULATE([Sales YTD], Kalender[tahun] = 2023)']), 1);
    expect(rows['3']).toBe(618);
    expect(rows['12']).toBe(7835);
  });

  it('ALL(Kalender) di dalam menghapus filter himpunan tanggal', () => {
    expect(byKey(run([K.tahun], ['CALCULATE(CALCULATE([Sales], ALL(Kalender)), DATESYTD(Kalender[tanggal]))']), 1)).toEqual({ 2023: 85879, 2024: 85879 });
  });

  it('filter pada kolom tanggal tabel tanggal menghapus filter lain pada tabel tanggal (DAX)', () => {
    const rows = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], Kalender[tanggal] >= DATE(2024, 12, 1))']), 2);
    expect(new Set(Object.values(rows))).toEqual(new Set([12000]));
    expect(Object.keys(rows)).toHaveLength(24);
  });

  it('pertumbuhan YoY (%) dan periode sebelumnya bersama measure biasa dalam satu query', () => {
    const rows = run([K.tahun, K.bulan], ['[Sales]', 'DIVIDE([Sales] - [Sales LY], [Sales LY])']);
    const yoy = byKey(rows, 2, 1);
    expect(yoy['2023-5']).toBeNull();
    expect(yoy['2024-5']).toBe(9);
    expect(Math.round((yoy['2024-2'] as number) * 1e6) / 1e6).toBe(Math.round(((2012 - 207) / 207) * 1e6) / 1e6);
  });

  it('rata-rata bergerak 3 bulan (galeri): dibagi jumlah bulan yang ada di jendela', () => {
    const window = 'DATESBETWEEN(Kalender[tanggal], EOMONTH(MAX(Kalender[tanggal]), -3) + 1, EOMONTH(MAX(Kalender[tanggal]), 0))';
    const expr = `DIVIDE(CALCULATE([Sales], ${window}), CALCULATE(DATEDIFF(MIN(Kalender[tanggal]), MAX(Kalender[tanggal]), MONTH) + 1, ${window}))`;
    const avg = byKey(run([K.tahun, K.bulan], [expr]), 2);
    expect(avg['2024-3']).toBeCloseTo(6044 / 3, 9);
    expect(avg['2023-2']).toBe(307 / 2);
    expect(avg['2023-1']).toBe(100);
  });
});

describe('TI atas kolom tanggal tabel fakta (tanpa tabel tanggal)', () => {
  it('hierarki tanggal otomatis dari kolom fakta; tanggal terakhir = transaksi terakhir yang terlihat', () => {
    const ytd = byKey(run([K.pjTahun, K.pjBulan], ['TOTALYTD([Sales], Penjualan[tanggal])'], [], TI_MODEL_FACT_DATE), 2);
    expect(ytd['2024-3']).toBe(6044);
    expect(ytd['2023-12']).toBe(7835);
    expect(total('TOTALYTD([Sales], Penjualan[tanggal])', [], TI_MODEL_FACT_DATE)).toBe(78044);
  });

  it('kunci dimensi lain ikut menentukan tanggal terakhir yang terlihat', () => {
    const ytd = byKey(run([K.toko, K.pjTahun, K.pjBulan], ['TOTALYTD([Sales], Penjualan[tanggal])'], [], TI_MODEL_FACT_DATE), 3);
    expect(ytd['A-2024-3']).toBe(6000);
    expect(ytd['B-2024-3']).toBe(44);
  });
});

describe('fungsi tanggal skalar', () => {
  it('EOMONTH, EDATE, DATEDIFF, aritmetika tanggal', () => {
    const rows = run(
      [],
      [
        'EOMONTH(DATE(2024, 1, 31), 1)',
        'EDATE(DATE(2024, 1, 31), 1)',
        'EDATE(DATE(2024, 3, 31), -1)',
        'DATEDIFF(DATE(2023, 12, 31), DATE(2024, 1, 1), YEAR)',
        'DATE(2024, 3, 1) - 1',
        'DATE(2024, 3, 1) - DATE(2024, 2, 1)',
        'EOMONTH(DATE(2023, 2, 10), 0)',
      ],
    );
    expect(rows[0]).toEqual(['2024-02-29', '2024-02-29', '2024-02-29', 1, '2024-02-29', 29, '2023-02-28']);
  });
});

describe('galat yang jelas', () => {
  const errorOf = (expr: string): MeasureError => {
    try {
      new MeasureCompiler(TI_MODEL).compile(expr);
    } catch (e) {
      if (e instanceof MeasureError) return e;
      throw e;
    }
    throw new Error(`tidak ada galat: ${expr}`);
  };
  it.each([
    ['DATESYTD(Kalender[tanggal])', 'tableFunctionAsValue'],
    ['TOTALYTD([Sales], Kalender[tahun])', 'tiNeedsDateColumn'],
    ['CALCULATE([Sales], DATEADD(Kalender[tanggal], Kalender[bulan], MONTH))', 'tiConstantRequired'],
    ['CALCULATE([Sales], DATEADD(Kalender[tanggal], -1, WEEK))', 'tiInvalidInterval'],
    ['CALCULATE([Sales], PARALLELPERIOD(Kalender[tanggal], -1, DAY))', 'tiInvalidInterval'],
    ['TOTALYTD([Sales], Kalender[tanggal], "13-45")', 'tiInvalidYearEnd'],
    ['CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], MAX(Penjualan[tanggal]), BLANK()))', 'tiAnchorUnsupported'],
    ['CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], [Sales], BLANK()))', 'referencedMeasureInvalid'],
    ['SUMX(DATESYTD(Kalender[tanggal]), 1)', 'iteratorTableUnsupported'],
    // Sejak Sub-fase 2D-2 iterasi atas VALUES didukung (contextTransition.test.ts); ALLSELECTED belum.
    ['SUMX(ALLSELECTED(Toko[id_toko]), [Sales])', 'iteratorTableUnsupported'],
    ['KEEPFILTERS(DATESYTD(Kalender[tanggal]))', 'invalidFilterArgument'],
  ])('%s → %s', (expr, code) => {
    const e = errorOf(expr);
    if (code === 'referencedMeasureInvalid') expect(['tiAnchorUnsupported', 'incompatibleTypes']).toContain(e.code);
    else expect(e.code).toBe(code);
  });
});
