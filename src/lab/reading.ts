import type { QueryResult } from '../engine/result';
import type { ChartEnv } from '../visuals/chartEnv';
import type { ResolvedField } from '../visuals/query';
import { readingSentences } from '../visuals/verdicts';

const DAY = /^\d{4}-\d{2}-\d{2}/;

/**
 * Bacaan otomatis atas hasil SQL: kolom pertama yang bukan angka menjadi nama, kolom angka pertama menjadi nilainya.
 * Tidak diketahui apakah angkanya boleh dijumlahkan, jadi total dan bagiannya tidak disebut.
 */
export function labReading(result: QueryResult, env: ChartEnv): string | null {
  const { columns, rows } = result;
  if (rows.length < 2) return null;
  const numeric = (j: number) => rows.some((r) => r[j] !== null) && rows.every((r) => r[j] === null || typeof r[j] === 'number');
  const name = columns.findIndex((_, j) => !numeric(j));
  const value = columns.findIndex((_, j) => numeric(j));
  if (name < 0 || value < 0 || new Set(rows.map((r) => String(r[name]))).size !== rows.length) return null;
  const dated = rows.every((r) => r[name] === null || DAY.test(String(r[name])));
  const field = (label: string, role: 'key' | 'measure', dataType: ResolvedField['dataType']): ResolvedField => ({ ref: { kind: 'column', tableId: '', column: label }, name: label, role, dataType, format: { kind: 'auto' } });
  const picked: QueryResult = { ...result, columns: [columns[name]!, columns[value]!], rows: rows.map((r) => [r[name] ?? null, r[value] ?? null]) };
  const said = readingSentences({ options: { overlap: true } }, { mainKeys: [field(columns[name]!, 'key', dated ? 'date' : 'text')], mainMeasures: [field(columns[value]!, 'measure', 'decimal')] }, { main: picked }, env);
  // Deret waktu: puncak dan titik terakhir. Selain itu: yang tertinggi dan dua berikutnya.
  return `${columns[value]}: ${(dated && said.length > 1 ? [said[0], said.at(-1)] : said.slice(0, 2)).join(' ')}`;
}
