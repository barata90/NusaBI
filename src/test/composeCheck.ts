import { parseReportText, REPORT_FORMAT, REPORT_VERSION } from '../report/serialize';
import { filtersForVisual } from '../report/filterContext';
import type { ModelSnapshot } from '../model/types';
import type { VisualConfig, VisualType } from '../report/types';
import { compose, type Composition } from '../composer/compose';
import { STARTERS } from '../composer/starters';
import type { Lang } from '../composer/words';
import { quoteIdent } from '../engine/sql';
import { VisualQueryBuilder } from '../visuals/query';
import type { TestDb } from './duckdbNode';
import { loadStarter } from './loadStarter';

/** Alat bersama untuk menguji mesin perancang atas data contoh (src/composer/*.test.ts). */

const loaded = new Map<string, Promise<{ db: TestDb; model: ModelSnapshot }>>();
const starter = (id: string, lang: Lang) => {
  const key = `${id}-${lang}`;
  if (!loaded.has(key)) loaded.set(key, loadStarter(id, lang));
  return loaded.get(key)!;
};

let run = 0;
/** Membuat dashboard dari sebuah prompt atas data contoh. `done` mengembalikan tabelnya untuk prompt berikutnya. */
export async function make(id: string, lang: Lang, prompt: string): Promise<{ made: Composition; db: TestDb; model: ModelSnapshot; done(): void }> {
  const { db, model } = await starter(id, lang);
  const turn = ++run;
  let n = 0;
  const engine = { query: db.query, exec: async (sql: string) => void db.run(sql) };
  const made = await compose({ engine, model, prompt, lang, currency: STARTERS.find((s) => s.id === id)!.currency?.[lang], newId: (p) => `${p}_${turn}_${++n}` });
  const done = () => {
    for (const x of made.tables) {
      const old = model.tables.find((y) => y.id === x.id);
      if (!old) db.run(`DROP TABLE IF EXISTS ${quoteIdent(x.sqlName)}`);
      if (!old || !x.rawSqlName || x.rawSqlName === (old.rawSqlName ?? old.sqlName)) continue;
      db.run(`DROP TABLE IF EXISTS ${quoteIdent(x.sqlName)}`);
      db.run(`ALTER TABLE ${quoteIdent(x.rawSqlName)} RENAME TO ${quoteIdent(old.sqlName)}`);
    }
  };
  return { made, db, model: { tables: made.tables, relationships: made.relationships, measures: made.measures }, done };
}

export const charts = (made: Composition): VisualConfig[] => made.pages.flatMap((p) => p.visuals).filter((v) => !['text', 'slicer', 'button'].includes(v.type));
export const types = (made: Composition): VisualType[] => charts(made).map((v) => v.type);

/** Yang salah pada sebuah dashboard; kosong bila semuanya baik. */
export async function faults(id: string, lang: Lang, prompt: string): Promise<string[]> {
  const { made, db, model, done } = await make(id, lang, prompt);
  const out: string[] = [];
  if (!charts(made).length) out.push('tanpa grafik');
  const builder = new VisualQueryBuilder(model);
  for (const page of made.pages) {
    for (const v of page.visuals) {
      const { x, y, w, h } = v.layout;
      if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > 24) out.push(`${page.name}: ${v.type} di luar kanvas`);
      for (const o of page.visuals) if (o.id > v.id && x < o.layout.x + o.layout.w && o.layout.x < x + w && y < o.layout.y + o.layout.h && o.layout.y < y + h) out.push(`${page.name}: ${v.type} menimpa ${o.type}`);
      if (v.type === 'text') {
        if (!v.options.text?.heading) out.push(`${page.name}: teks tanpa judul`);
        continue;
      }
      try {
        const { plans } = builder.build(v, filtersForVisual(page, v, null, undefined, { reportFilters: made.design.filters }), undefined);
        for (const plan of Object.values(plans)) {
          const res = db.run(plan!.sql);
          if (!res.rows.length && v.type !== 'slicer') out.push(`${page.name}: ${v.type} "${v.title ?? ''}" kosong`);
          else if (v.type === 'kpi' && res.rows[0]?.[0] === null) out.push(`${page.name}: KPI "${v.title ?? ''}" tanpa nilai`);
        }
      } catch (e) {
        out.push(`${page.name}: ${v.type} "${v.title ?? ''}" gagal: ${String(e)}`);
      }
    }
  }
  parseReportText(
    JSON.stringify({ format: REPORT_FORMAT, version: REPORT_VERSION, app: 'test', savedAt: new Date(0).toISOString(), name: 'test', model, report: { pages: made.pages, theme: { mode: 'light', paletteId: 'standar' }, bookmarks: [], geo: [], filters: made.design.filters } }),
  );
  done();
  return out;
}
