import type { ColumnMeta, DataType } from '../../model/types';
import { sqlTypeForDataType } from '../../model/types';
import type { QueryEngine } from '../result';
import { quoteIdent } from '../sql';
import { describeRelation } from './importer';

export interface Aligned {
  /** Kolom yang sudah tidak ada. */
  missing: string[];
  /** Kolom yang isinya tidak lagi dapat dibaca sebagai tipe yang dipakai laporannya, dan banyaknya nilai itu. */
  changed: Array<{ column: string; from: DataType; to: DataType; lost: number }>;
}

/** Syarat sebuah nilai yang rusak bila tipenya diubah: tidak terbaca, atau terbaca tetapi menjadi nilai lain. */
function broken(c: string, from: DataType, to: DataType, type: string): string {
  const cast = `TRY_CAST(${c} AS ${type})`;
  if (to === 'integer' && from === 'decimal') return `${cast} IS NULL OR ${cast}::DOUBLE <> ${c}`;
  if (to === 'date' && from === 'datetime') return `${cast} IS NULL OR ${cast}::TIMESTAMP <> ${c}`;
  if (to === 'boolean' && (from === 'integer' || from === 'decimal')) return `${c} NOT IN (0, 1)`;
  return `${cast} IS NULL`;
}

/**
 * Database yang berbeda memberi tipe yang berbeda untuk isi yang sama (SQLite dan Oracle bahkan menebaknya dari isinya).
 * Tabel yang dibaca lagi dikembalikan ke tipe yang dipakai laporannya, tetapi hanya bila tidak ada nilai yang berubah.
 * Bilangan bulat yang sekarang punya desimal dibiarkan menjadi desimal: hitungannya tetap sama, dan tidak ada yang dibulatkan.
 */
export async function alignColumns(engine: QueryEngine & { exec(sql: string): Promise<void> }, table: string, wanted: Array<Pick<ColumnMeta, 'name' | 'dataType'>>): Promise<Aligned> {
  const out: Aligned = { missing: [], changed: [] };
  const name = quoteIdent(table);
  const now = await describeRelation(engine, `SELECT * FROM ${name}`);
  for (const { name: column, dataType: to } of wanted) {
    const from = now.find((c) => c.name === column)?.dataType;
    if (!from) {
      out.missing.push(column);
      continue;
    }
    if (from === to || to === 'other') continue;
    const type = sqlTypeForDataType(to);
    const c = quoteIdent(column);
    const [row] = (await engine.query(`SELECT count(*) FROM ${name} WHERE ${c} IS NOT NULL AND (${broken(c, from, to, type)})`)).rows;
    const lost = Number(row?.[0]);
    if (lost === 0) await engine.exec(`ALTER TABLE ${name} ALTER ${c} TYPE ${type} USING CAST(${c} AS ${type})`);
    else if (!(to === 'integer' && from === 'decimal')) out.changed.push({ column, from, to, lost });
  }
  return out;
}
