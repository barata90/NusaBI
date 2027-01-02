#!/usr/bin/env node
/**
 * Mengambil laporan NusaBI yang terbit di situs setiap proyek portofolio, memeriksanya dengan pembaca laporan aplikasi
 * ini, lalu menyimpannya di public/projects/ untuk menu Proyek. Angka di kartu proyek (tabel, baris, measure, halaman)
 * dihitung dari berkas yang sama dan ditulis ke src/projects/facts.json, sehingga tidak dapat berbeda dari isinya.
 *
 * Pemakaian: npm run projects:sync            semua proyek
 *            npm run projects:sync -- <id>     satu proyek
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const OUT = join(ROOT, 'public', 'projects');
const FACTS = join(ROOT, 'src', 'projects', 'facts.json');

/** `files`: laporannya menunggu berkas sumber, yang letaknya di folder ini dengan nama huruf kecil dan garis bawah. */
const SOURCES = {
  'everyone-accounted-for': { report: 'https://everyone-accounted-for.vercel.app/report/data/people.nusabi.json' },
  'every-line-checked': { report: 'https://every-line-checked.vercel.app/report/data/audit.nusabi.json' },
  'cause-for-alarm': { report: 'https://cause-for-alarm.vercel.app/report/data/alarm.nusabi.json' },
  'first-to-notice': { report: 'https://first-to-notice.vercel.app/report/data/watch.nusabi.json' },
  'straight-answers': { report: 'https://straight-answers.vercel.app/report/data/survey.nusabi.json' },
  'sunday-to-thursday': { report: 'https://sunday-to-thursday.vercel.app/report/data/week.nusabi.json' },
  'wellhead-to-boardroom': { report: 'https://wellhead-to-boardroom.vercel.app/report/data/report.json', files: 'https://wellhead-to-boardroom.vercel.app/report/data/' },
};

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

const server = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { parseReportText, encodeTableData, decodeTableData } = await server.ssrLoadModule('/src/report/serialize.ts');
  const { isGeneratedTable } = await server.ssrLoadModule('/src/model/types.ts');
  const { parseParquet } = await server.ssrLoadModule('/src/engine/import/sources.ts');
  const { importParsed } = await server.ssrLoadModule('/src/engine/import/importer.ts');
  const { createTestDb } = await server.ssrLoadModule('/src/test/duckdbNode.ts');
  const { factsOf } = await server.ssrLoadModule('/src/projects/facts.ts');
  const { tableToIPC } = await import('apache-arrow');
  // Tabel hasil DuckDB versi Node berasal dari salinan Arrow lain (CommonJS), sehingga ditulis oleh salinan itu juga.
  const nodeArrow = createRequire(import.meta.url)('apache-arrow');

  mkdirSync(OUT, { recursive: true });
  let facts = {};
  try {
    facts = JSON.parse(readFileSync(FACTS, 'utf8'));
  } catch {
    // Pertama kali: berkasnya belum ada.
  }
  const wanted = process.argv.slice(2);
  for (const [id, source] of Object.entries(SOURCES).filter(([x]) => !wanted.length || wanted.includes(x))) {
    const report = parseReportText(await (await get(source.report)).text());
    const raw = report.model.tables.filter((t) => !isGeneratedTable(t));
    if (!report.data && source.files) {
      const db = await createTestDb();
      const engine = {
        query: db.query,
        exec: async (sql) => void db.run(sql),
        insertArrow: async (table, name, create) => db.conn.insertArrowFromIPCStream(tableToIPC(table, 'stream'), { name, create }),
      };
      report.data = {};
      for (const [i, table] of raw.entries()) {
        const name = table.source.fileName.toLowerCase().replace(/[^a-z0-9.]+/g, '_');
        await importParsed(engine, await parseParquet(await (await get(source.files + name)).blob()), `t${i}`);
        const arrow = db.conn.query(`SELECT * FROM t${i}`);
        report.data[table.id] = await encodeTableData(nodeArrow.tableToIPC(arrow, 'stream'), arrow.numRows);
        db.conn.insertArrowFromIPCStream(await decodeTableData(report.data[table.id]), { name: `k${i}`, create: true });
        const back = Number(db.run(`SELECT count(*) FROM k${i}`).rows[0][0]);
        if (back !== arrow.numRows) throw new Error(`${id}: ${table.name} tersimpan ${back} dari ${arrow.numRows} baris`);
      }
    }
    const missing = raw.filter((t) => !report.data?.[t.id]).map((t) => t.name);
    if (missing.length) throw new Error(`${id}: tanpa data untuk ${missing.join(', ')}`);
    const text = JSON.stringify(report);
    writeFileSync(join(OUT, `${id}.nusabi.json`), text);
    facts[id] = factsOf(report, Buffer.byteLength(text));
    console.log(`${id}: ${facts[id].tables} tabel, ${facts[id].rows} baris, ${facts[id].measures} measure, ${facts[id].pages.length} halaman, ${Math.round(facts[id].bytes / 1024)} kB`);
  }
  writeFileSync(FACTS, `${JSON.stringify(facts, null, 2)}\n`);
} finally {
  await server.close();
}
process.exit(0);
