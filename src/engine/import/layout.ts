/**
 * Tata letak lembar ekspor laporan (T09): judul di atas baris header dan baris total di bawah data.
 *
 * Kedua deteksi sengaja sempit agar tidak ada baris data yang hilang diam-diam:
 * - Baris header hanya dicari di bawah baris "jarang" (judul, periode, baris kosong) di awal berkas;
 *   begitu ada baris lebar yang bukan header, deteksi berhenti dan baris pertama tetap header.
 * - Baris total hanya baris terakhir yang diawali kata total/jumlah dan setiap angkanya sama dengan
 *   jumlah kolom itu pada baris-baris di atasnya, sehingga isinya dapat dihitung ulang dari data.
 * Hasil deteksi selalu ditampilkan di dialog impor sebagai opsi yang dapat diubah.
 */

export const TOTAL_LABEL = /^(grand\s+)?(sub\s*)?(total|jumlah|grand\s*total)\b/i;

function blank(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

function isLabel(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return s !== '' && !/^[+-]?[\d.,\s%]+$/.test(s);
}

/** Indeks (0-based) baris header; 0 bila baris pertama adalah header atau tidak ada judul di atasnya. */
export function detectHeaderRow(rows: readonly (readonly unknown[])[], maxScan = 30): number {
  const sample = rows.slice(0, 50);
  const width = sample.reduce((w, r) => Math.max(w, r.filter((v) => !blank(v)).length), 0);
  if (width < 2) return 0;
  const threshold = Math.max(2, Math.ceil(width * 0.6));
  for (let i = 0; i < Math.min(maxScan, rows.length); i++) {
    const r = rows[i]!;
    const filled = r.filter((v) => !blank(v));
    if (filled.length < threshold) continue;
    // Baris lebar pertama: header bila semuanya label teks dan ada baris sesudahnya; selain itu data.
    return i > 0 && filled.every(isLabel) && rows.slice(i + 1).some((x) => x.some((v) => !blank(v))) ? i : 0;
  }
  return 0;
}

export interface TotalRow {
  /** Indeks baris di `body`. */
  index: number;
  label: string;
  /** Kolom yang angkanya sama dengan jumlah baris di atasnya. */
  columns: string[];
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Baris total di akhir `body` (baris berorientasi array, nama kolom di `names`), atau null. */
export function detectTotalRow(names: readonly string[], body: readonly (readonly unknown[])[]): TotalRow | null {
  let index = body.length - 1;
  while (index >= 0 && body[index]!.every(blank)) index--;
  if (index < 1) return null;
  const row = body[index]!;
  const first = row.find((v) => !blank(v));
  if (typeof first !== 'string' || !TOTAL_LABEL.test(first.trim())) return null;
  const columns: string[] = [];
  for (let c = 0; c < row.length; c++) {
    const v = row[c];
    if (typeof v !== 'number') continue;
    let sum = 0;
    for (let i = 0; i < index; i++) {
      const x = body[i]![c];
      if (typeof x === 'number') sum += x;
    }
    if (!near(sum, v)) return null;
    columns.push(names[c] ?? `#${c + 1}`);
  }
  return columns.length ? { index, label: first.trim(), columns } : null;
}
