#!/usr/bin/env node
/**
 * Menyiapkan contoh yang langsung dapat dijalankan: data NusaMart dari `samples/` ditulis ke sebuah database SQLite, dan
 * laporan contohnya diarahkan ke database itu. `node server/example/prepare.mjs [folder] [nama sambungan]`
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const samples = join(here, '..', '..', 'samples');
const out = resolve(process.argv[2] ?? join(here, 'data'));
const connection = process.argv[3] ?? 'penjualan';

/** Nama tabel di database menurut berkas asalnya. */
const TABLES = { 'penjualan.csv': 'penjualan', 'target_bulanan.csv': 'target_bulanan', 'kalender.csv': 'kalender', 'produk.csv': 'produk', 'toko_mentah.csv': 'toko' };

const report = JSON.parse(readFileSync(join(samples, 'contoh-penjualan.nusabi.json'), 'utf8'));
report.version = 17;
for (const table of report.model.tables) {
  const name = TABLES[table.source.fileName];
  if (name) table.source = { format: 'database', fileName: name, database: { connection, table: { schema: null, name } } };
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'penjualan.nusabi.json'), JSON.stringify(report));

function parseCsv(text) {
  const rows = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line) continue;
    rows.push([...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].slice(0, -1).map((m) => m[1].replace(/^"|"$/g, '').replaceAll('""', '"')));
  }
  return rows;
}

const { DatabaseSync } = await import('node:sqlite');
const path = join(out, 'penjualan.sqlite');
rmSync(path, { force: true });
const db = new DatabaseSync(path);
for (const [file, name] of Object.entries(TABLES)) {
  const [head, ...rows] = parseCsv(readFileSync(join(samples, file), 'utf8'));
  // Tipe seperti yang lazim di database: angka sebagai angka (BigInt disimpan sebagai bilangan bulat), tanggal sebagai teks ISO, ya/tidak sebagai 1 dan 0.
  const value = (v) => (v === '' ? null : /^-?\d+$/.test(v) ? BigInt(v) : /^-?\d+\.\d+$/.test(v) ? Number(v) : /^\d\d\/\d\d\/\d{4}$/.test(v) ? v.split('/').reverse().join('-') : v === 'true' ? 1n : v === 'false' ? 0n : v);
  db.exec(`CREATE TABLE ${name} (${head.map((h) => `"${h}"`).join(', ')})`);
  const insert = db.prepare(`INSERT INTO ${name} VALUES (${head.map(() => '?').join(', ')})`);
  db.exec('BEGIN');
  for (const row of rows) insert.run(...head.map((_, i) => value(row[i] ?? '')));
  db.exec('COMMIT');
}
db.close();
console.log(`Contoh siap di ${out}`);
