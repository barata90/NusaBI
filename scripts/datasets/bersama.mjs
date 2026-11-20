/**
 * Utilitas bersama skrip dataset demo: penulis CSV, PRNG deterministik, tanggal UTC, dan pembaca CSV
 * sederhana (mendukung tanda kutip). Dipakai `bangkit-sintetis.mjs` dan `unduh-terbuka.mjs`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATASETS = join(ROOT, 'datasets');

/** PRNG mulberry32 agar hasil identik di setiap mesin. */
export function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bilangan acak normal baku (Box-Muller) dari PRNG seragam. */
export function normal(rand) {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Bilangan Poisson (algoritma Knuth untuk rata-rata kecil, pendekatan normal untuk rata-rata besar). */
export function poisson(rand, mean) {
  if (mean <= 0) return 0;
  if (mean > 30) return Math.max(0, Math.round(mean + Math.sqrt(mean) * normal(rand)));
  const l = Math.exp(-mean);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > l);
  return k - 1;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
export const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Daftar tanggal UTC dari `start` sampai `end` (inklusif), format YYYY-MM-DD. */
export function days(start, end) {
  const out = [];
  for (let d = new Date(`${start}T00:00:00Z`); d <= new Date(`${end}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) out.push(d);
  return out;
}

function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Menulis CSV (UTF-8, pemisah koma, akhir baris LF) dan mengembalikan ringkasan untuk katalog. */
export function writeCsv(path, header, rows) {
  mkdirSync(dirname(path), { recursive: true });
  const text = [header, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
  writeFileSync(path, text);
  return { path, rows: rows.length, columns: header, bytes: Buffer.byteLength(text) };
}

/** Pengurai teks CSV sederhana (koma, tanda kutip ganda); baris pertama sebagai header. */
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...data] = rows;
  return data.filter((r) => r.length > 1 || r[0] !== '').map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

export function readCsv(path) {
  return parseCsv(readFileSync(path, 'utf8'));
}

/** Ringkasan berkas untuk katalog: jalur relatif terhadap root repo, jumlah baris dan kolom, ukuran. */
export function summary(info) {
  return { berkas: info.path.slice(ROOT.length + 1).split('\\').join('/'), baris: info.rows, kolom: info.columns, ukuran_byte: info.bytes };
}
