import type { AnchorExpr, SetExpr } from '../engine/measure/compiler';

/**
 * Menerjemahkan himpunan dinamis (fungsi tabel *time intelligence*) menjadi relasi SQL
 * `(k…, v)`: untuk setiap baris konteks (kunci visual yang memengaruhi kolom tanggal),
 * himpunan tanggal `v` yang menjadi filter. Semua tahap membatasi hasil pada tanggal yang
 * ada di kolom (`all`), sama dengan DAX. Relasi masukan dan keluaran selalu unik per (k, v).
 */
export interface SetSqlContext {
  /** Nilai kolom yang terlihat di konteks luar per baris konteks: SELECT k…, v. */
  visible: string;
  /** Seluruh nilai kolom (tanpa filter, tanpa BLANK): SELECT v. */
  all: string;
  /** Nama kolom kunci baris konteks, mis. ['k0', 'k2']. */
  keys: string[];
}

const MONTHS = { month: 1, quarter: 3, year: 12 } as const;
type Unit = keyof typeof MONTHS;

const addMonths = (d: string, m: number) => `CAST(${d} + to_months(${m}) AS DATE)`;
const addDays = (d: string, n: number) => `CAST(${d} + (${n}) AS DATE)`;
const periodStart = (d: string, unit: Unit) => `CAST(date_trunc('${unit}', ${d}) AS DATE)`;
const periodEnd = (d: string, unit: Unit) => `CAST(CAST(date_trunc('${unit}', ${d}) AS DATE) + to_months(${MONTHS[unit]}) AS DATE) - 1`;

/** Awal tahun (fiskal) yang memuat tanggal `d`; akhir tahun bawaan 31 Desember. */
function yearStart(d: string, yearEnd?: { month: number; day: number }): string {
  if (!yearEnd || (yearEnd.month === 12 && yearEnd.day === 31)) return periodStart(d, 'year');
  // Akhir tahun fiskal di tahun y; hari dijepit ke akhir bulan (mis. 29 Feb pada tahun bukan kabisat).
  const end = (y: string) => `least(make_date(${y}, ${yearEnd.month}, 1) + ${yearEnd.day - 1}, last_day(make_date(${y}, ${yearEnd.month}, 1)))`;
  return `(CASE WHEN ${d} > ${end(`year(${d})`)} THEN ${end(`year(${d})`)} + 1 ELSE ${end(`year(${d}) - 1`)} + 1 END)`;
}

function anchorSql(a: AnchorExpr, alias: string): string {
  return a.frag.render({
    col: () => {
      throw new Error('kolom tidak valid pada batas tanggal');
    },
    atom: (id) => `${alias}.${a.atoms[id] ?? 'hi'}`,
  });
}

export function renderSet(set: SetExpr, ctx: SetSqlContext): string {
  const keys = ctx.keys;
  const lead = (alias?: string) => keys.map((k) => `${alias ? `${alias}.` : ''}${k}, `).join('');
  const groupBy = keys.length ? ` GROUP BY ${keys.join(', ')}` : '';
  const sameKeys = (a: string, b: string) => keys.map((k) => ` AND ${a}.${k} IS NOT DISTINCT FROM ${b}.${k}`).join('');
  const bounds = (input: string) => `SELECT ${lead()}MIN(v) AS lo, MAX(v) AS hi FROM (${input}) AS i${groupBy}`;
  const range = (from: string, lo: string, hi: string) => `SELECT ${lead('x')}a.v FROM (${from}) AS x JOIN (${ctx.all}) AS a ON a.v BETWEEN ${lo} AND ${hi}`;

  switch (set.kind) {
    case 'visible':
      return ctx.visible;

    case 'toDate': {
      const start = set.period === 'year' ? yearStart('x.hi', set.yearEnd) : periodStart('x.hi', set.period);
      return range(bounds(renderSet(set.input, ctx)), start, 'x.hi');
    }

    case 'shift': {
      const input = renderSet(set.input, ctx);
      if (set.interval === 'day') {
        return `SELECT DISTINCT ${lead('i')}a.v FROM (${input}) AS i JOIN (${ctx.all}) AS a ON a.v = ${addDays('i.v', set.n)}`;
      }
      // Setiap tanggal digeser; tanggal yang tidak ada di bulan tujuan dijepit ke akhir bulan.
      // Bila dua hari terakhir sebuah bulan ikut terpilih, hasil diperluas sampai akhir bulan tujuan
      // (semantik "extension" DATEADD), sehingga Februari penuh → Maret penuh.
      const m = set.n * MONTHS[set.interval];
      const shifted = addMonths('i.v', m);
      return `WITH i AS (${input}) SELECT DISTINCT ${lead('x')}a.v FROM (
  SELECT ${lead('i')}${shifted} AS lo, CASE WHEN i.v = last_day(i.v) AND p.v IS NOT NULL THEN last_day(${shifted}) ELSE ${shifted} END AS hi
  FROM i LEFT JOIN i AS p ON p.v = CAST(i.v - 1 AS DATE)${sameKeys('p', 'i')}
) AS x JOIN (${ctx.all}) AS a ON a.v BETWEEN x.lo AND x.hi`;
    }

    case 'parallel': {
      const m = set.n * MONTHS[set.interval];
      return range(bounds(renderSet(set.input, ctx)), periodStart(addMonths('x.lo', m), set.interval), periodEnd(addMonths('x.hi', m), set.interval));
    }

    case 'previous': {
      // Berdasarkan tanggal pertama di konteks (PREVIOUSDAY/MONTH/QUARTER/YEAR).
      const from = bounds(renderSet(set.input, ctx));
      switch (set.interval) {
        case 'day':
          return range(from, addDays('x.lo', -1), addDays('x.lo', -1));
        case 'month':
        case 'quarter': {
          const s = periodStart('x.lo', set.interval);
          return range(from, addMonths(s, -MONTHS[set.interval]), `${s} - 1`);
        }
        case 'year': {
          const s = yearStart('x.lo', set.yearEnd);
          return range(from, addMonths(s, -12), `${s} - 1`);
        }
      }
      break;
    }

    case 'between': {
      // BLANK sebagai batas awal/akhir berarti tanggal paling awal/akhir di kolom (DAX).
      const lo = `COALESCE(${anchorSql(set.start, 'x')}, (SELECT MIN(v) FROM (${ctx.all}) AS m))`;
      const hi = `COALESCE(${anchorSql(set.end, 'x')}, (SELECT MAX(v) FROM (${ctx.all}) AS m))`;
      return range(bounds(ctx.visible), lo, hi);
    }

    case 'inPeriod': {
      const s = anchorSql(set.start, 'x');
      const e = set.interval === 'day' ? addDays(s, set.n) : addMonths(s, set.n * MONTHS[set.interval]);
      // n > 0: [awal, awal + n); n < 0: (awal + n, awal]; n = 0: kosong.
      const cond = set.n > 0 ? `a.v >= ${s} AND a.v < ${e}` : set.n < 0 ? `a.v > ${e} AND a.v <= ${s}` : 'FALSE';
      return `SELECT ${lead('x')}a.v FROM (${bounds(ctx.visible)}) AS x JOIN (${ctx.all}) AS a ON ${cond}`;
    }

    case 'edge':
      return `SELECT ${lead()}${set.which === 'first' ? 'MIN' : 'MAX'}(v) AS v FROM (${renderSet(set.input, ctx)}) AS i${groupBy}`;

    case 'periodEdge': {
      // Periode yang memuat tanggal pertama (STARTOF…) atau terakhir (ENDOF…) yang terlihat; hasilnya
      // tanggal pertama/terakhir di kolom pada periode itu (selalu satu tanggal per baris konteks).
      const d = set.which === 'start' ? 'x.lo' : 'x.hi';
      const lo = set.period === 'year' ? yearStart(d, set.yearEnd) : periodStart(d, set.period);
      const hi = set.period === 'year' ? `${addMonths(yearStart(d, set.yearEnd), 12)} - 1` : periodEnd(d, set.period);
      const keySel = keys.map((k) => `x.${k} AS ${k}, `).join('');
      const keyGroup = keys.length ? ` GROUP BY ${keys.map((k) => `x.${k}`).join(', ')}` : '';
      return `SELECT ${keySel}${set.which === 'start' ? 'MIN' : 'MAX'}(a.v) AS v FROM (${bounds(renderSet(set.input, ctx))}) AS x JOIN (${ctx.all}) AS a ON a.v BETWEEN ${lo} AND ${hi}${keyGroup}`;
    }

    case 'next': {
      // Periode penuh sesudah periode tanggal terakhir yang terlihat (dokumentasi DAX terbaru).
      const from = bounds(renderSet(set.input, ctx));
      switch (set.interval) {
        case 'day':
          return range(from, addDays('x.hi', 1), addDays('x.hi', 1));
        case 'month':
        case 'quarter': {
          const s = addMonths(periodStart('x.hi', set.interval), MONTHS[set.interval]);
          return range(from, s, `${addMonths(s, MONTHS[set.interval])} - 1`);
        }
        case 'year': {
          const s = addMonths(yearStart('x.hi', set.yearEnd), 12);
          return range(from, s, `${addMonths(s, 12)} - 1`);
        }
      }
      break;
    }
  }
  throw new Error('himpunan tidak dikenal');
}
