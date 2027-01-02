import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { materializeAll, rawTableName } from '../engine/transform/materialize';
import { isGeneratedTable } from '../model/types';
import { filtersForVisual } from '../report/filterContext';
import { decodeTableData, parseReportText } from '../report/serialize';
import { createTestDb } from '../test/duckdbNode';
import { nodeEngine } from '../test/loadReport';
import { VisualQueryBuilder } from '../visuals/query';
import { PROJECT_SKILLS, PROJECTS, projectFacts } from './catalog';
import { factsOf } from './facts';

const DIR = join(__dirname, '..', '..', 'public', 'projects');
/** Kata Indonesia yang tidak mungkin ada di laporan berbahasa Inggris. */
const INDONESIAN = /\b(yang|dan|dengan|untuk|dari|jumlah|bulan|tahun|halaman|belum|tidak|lainnya|nilai)\b/i;

describe('proyek portofolio', () => {
  it('setiap proyek punya kecakapan, dan setiap kecakapan punya proyek', () => {
    for (const p of PROJECTS) expect(p.skills.length).toBeGreaterThan(0);
    for (const s of PROJECT_SKILLS) expect(PROJECTS.some((p) => p.skills.includes(s))).toBe(true);
  });

  for (const project of PROJECTS) {
    it(`${project.title}: laporannya terbuka, angka di kartunya cocok, dan setiap visualnya dapat dihitung`, { timeout: 120_000 }, async () => {
      const text = readFileSync(join(DIR, `${project.id}.nusabi.json`), 'utf8');
      const report = parseReportText(text);
      expect(factsOf(report, Buffer.byteLength(text))).toEqual(projectFacts(project.id));
      expect(existsSync(join(DIR, `${project.id}.webp`))).toBe(true);

      for (const page of report.report.pages) {
        expect(page.name).not.toMatch(INDONESIAN);
        for (const v of page.visuals) expect(`${v.title ?? ''} ${v.options.subtitle ?? ''} ${v.options.text ?? ''}`).not.toMatch(INDONESIAN);
      }

      const db = await createTestDb();
      let tables = structuredClone(report.model.tables);
      for (const table of tables.filter((x) => !isGeneratedTable(x))) {
        const conn = db.conn as unknown as { insertArrowFromIPCStream(ipc: Uint8Array, to: { name: string; create: boolean }): void };
        conn.insertArrowFromIPCStream(await decodeTableData(report.data![table.id]!), { name: rawTableName(table), create: true });
      }
      await materializeAll(
        nodeEngine(db),
        () => tables,
        (id, patch) => {
          tables = tables.map((x) => (x.id === id ? { ...x, ...patch } : x));
        },
      );
      expect(tables.flatMap((x) => x.stepIssues ?? [])).toEqual([]);
      const builder = new VisualQueryBuilder({ ...report.model, tables });
      let plans = 0;
      for (const page of report.report.pages) {
        for (const visual of page.visuals) {
          const queries = builder.build(visual, filtersForVisual(page, visual, null, undefined), undefined);
          for (const plan of Object.values(queries.plans)) {
            expect(() => db.run(plan.sql), `${page.name}: ${visual.title}`).not.toThrow();
            plans++;
          }
        }
      }
      expect(plans).toBeGreaterThan(10);
    });
  }
});
