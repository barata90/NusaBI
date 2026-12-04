import { columnRefText, measureRefText } from '../engine/measure/compiler';
import type { FormatSpec, ModelSnapshot, TableMeta } from '../model/types';

/**
 * Ringkasan model yang dikirim ke asisten (Sub-fase 3C): nama dan tipe kolom, jumlah baris, relasi,
 * dan measure beserta ekspresinya. Baris data tidak pernah disertakan. Contoh nilai kolom teks hanya
 * ditambahkan bila pengguna mengizinkannya (`samples`). Keluaran deterministik (urutan model) agar
 * awalan permintaan dapat di-cache oleh prompt caching dan ditampilkan apa adanya kepada pengguna.
 */

/** Contoh nilai per kolom teks, dengan kunci `Tabel[kolom]` (lihat sampleKey). */
export type SampleValues = Record<string, string[]>;

export const SAMPLE_LIMIT = 20;
/** Kolom dengan nilai unik lebih banyak dari ini tidak diberi contoh (kemungkinan ID atau teks bebas). */
export const SAMPLE_MAX_DISTINCT = 50;
const SAMPLE_MAX_LENGTH = 60;

export function sampleKey(table: TableMeta, column: string): string {
  return columnRefText(table.name, column);
}

function formatText(f: FormatSpec): string {
  switch (f.kind) {
    case 'currency':
      return `currency ${f.currency ?? 'IDR'}`;
    case 'percent':
      return 'percent';
    case 'number':
      return 'number';
    case 'date':
      return 'date';
    case 'text':
      return 'text';
    default:
      return 'auto';
  }
}

const quoteValue = (v: string) => `"${v.replace(/"/g, '""')}"`;

export function buildModelContext(model: ModelSnapshot, samples: SampleValues = {}): string {
  const lines: string[] = ['# Tables'];
  const tableName = (id: string) => model.tables.find((t) => t.id === id)?.name ?? id;
  for (const t of model.tables) {
    const marks = [`${t.rowCount} rows`];
    if (t.dateTable) marks.push(`date table on ${t.dateTable.column}`);
    if (t.hidden) marks.push('hidden');
    lines.push(`${t.name}: ${marks.join(', ')}`);
    const hidden = new Set(t.hiddenColumns ?? []);
    for (const c of t.columns) lines.push(`  ${c.name}: ${c.dataType}${hidden.has(c.name) || c.hidden ? ', hidden' : ''}`);
  }
  if (model.relationships.length) {
    lines.push('', '# Relationships');
    for (const r of model.relationships) {
      const from = columnRefText(tableName(r.fromTableId), r.fromColumn);
      const to = columnRefText(tableName(r.toTableId), r.toColumn);
      lines.push(`${from} -> ${to}${r.active ? '' : ' (inactive)'}`);
    }
  }
  if (model.measures.length) {
    lines.push('', '# Measures');
    for (const m of model.measures) {
      // Baris lanjutan diberi indentasi agar komentar "//" di ekspresi tidak menelan baris berikutnya.
      const [first, ...rest] = m.expression.trim().split(/\r?\n/);
      lines.push(`${measureRefText(m.name)} = ${first ?? ''}`, ...rest.map((l) => `    ${l.trim()}`));
      const meta = [`format: ${formatText(m.format)}`, `table: ${tableName(m.tableId)}`];
      if (m.hidden) meta.push('hidden');
      lines.push(`  (${meta.join('; ')})`);
    }
  }
  const sampled = Object.entries(samples).filter(([, values]) => values.length);
  if (sampled.length) {
    lines.push('', '# Sample values');
    for (const [key, values] of sampled) {
      lines.push(`${key}: ${values.slice(0, SAMPLE_LIMIT).map((v) => quoteValue(v.length > SAMPLE_MAX_LENGTH ? v.slice(0, SAMPLE_MAX_LENGTH) : v)).join(', ')}`);
    }
  }
  return lines.join('\n');
}

/** Kolom teks yang boleh diberi contoh nilai: tabel dan kolom yang tidak disembunyikan. */
export function sampleCandidates(model: ModelSnapshot): Array<{ table: TableMeta; column: string }> {
  const out: Array<{ table: TableMeta; column: string }> = [];
  for (const t of model.tables) {
    if (t.hidden) continue;
    const hidden = new Set(t.hiddenColumns ?? []);
    for (const c of t.columns) if (c.dataType === 'text' && !c.hidden && !hidden.has(c.name)) out.push({ table: t, column: c.name });
  }
  return out;
}
