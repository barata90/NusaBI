import type { QueryResult } from '../engine/result';

const cell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  // Teks kosong berbeda dari sel yang tidak berisi.
  if (s === '') return '""';
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const csvText = (r: Pick<QueryResult, 'columns' | 'rows'>): string => [r.columns, ...r.rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
