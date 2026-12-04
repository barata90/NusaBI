import { MeasureCompiler } from '../engine/measure/compiler';
import { dependencyOrder, dependentsOf } from '../engine/transform/deps';
import { materializeTable, separateRaw, type MaterializeEngine } from '../engine/transform/materialize';
import { checkRelationship, judgeRelationship } from '../model/relationships';
import { quoteIdent } from '../engine/sql';
import { isGeneratedTable, type Measure, type Relationship, type StepIssue, type TableMeta } from '../model/types';
import type { SkippedItem, TemplatePlan } from './plan';

/**
 * Menjalankan rencana template pada engine: data mentah tabel pengguna yang baru mendapat langkah
 * dipisahkan, tabel terdampak dimaterialisasi sesuai urutan dependensi, relasi diperiksa dengan aturan
 * yang sama seperti dialog relasi, dan measure dikompilasi terhadap model akhir. Relasi atau measure yang
 * gagal tidak dipasang dan dilaporkan sebagai item yang dilewati. Modul ini tidak menyentuh store aplikasi
 * sehingga dapat diuji dengan DuckDB di Node.
 */

export interface AppliedTemplate {
  tables: TableMeta[];
  /** Relasi baru yang lolos pemeriksaan (status aktif mengikuti pemeriksaan ambiguitas). */
  relationships: Relationship[];
  measures: Measure[];
  /** Langkah transformasi yang gagal, per tabel. */
  issues: Array<{ tableId: string; issues: StepIssue[] }>;
  skipped: SkippedItem[];
}

export async function materializePlan(
  engine: MaterializeEngine,
  plan: TemplatePlan,
  existing: { tables: TableMeta[]; relationships: Relationship[]; measures: Measure[] },
): Promise<AppliedTemplate> {
  let tables = plan.tables.map((t) => ({ ...t }));
  const update = (id: string, patch: Partial<TableMeta>) => {
    tables = tables.map((t) => (t.id === id ? { ...t, ...patch } : t));
  };
  const separated: Array<{ sqlName: string; raw: string }> = [];
  const affected = new Set([...plan.modified, ...plan.created, ...plan.modified.flatMap((id) => dependentsOf(id, tables))]);
  const issues: AppliedTemplate['issues'] = [];
  try {
    for (const id of plan.modified) {
      const meta = tables.find((t) => t.id === id);
      if (!meta || isGeneratedTable(meta) || meta.rawSqlName || !meta.steps?.length) continue;
      const patch = await separateRaw(engine, meta, tables);
      if (patch.rawSqlName) separated.push({ sqlName: meta.sqlName, raw: patch.rawSqlName });
      update(id, patch);
    }
    for (const id of dependencyOrder(tables).order) {
      if (!affected.has(id)) continue;
      const meta = tables.find((t) => t.id === id)!;
      const outcome = await materializeTable(engine, meta, tables);
      update(id, outcome.patch);
      const own = outcome.patch.stepIssues ?? [];
      if (own.length) issues.push({ tableId: id, issues: own });
    }
  } catch (e) {
    await rollback(engine, plan, existing.tables, separated, affected);
    throw e;
  }

  const skipped = [...plan.skipped];
  const label = (r: Relationship) => {
    const name = (id: string) => tables.find((t) => t.id === id)?.name ?? id;
    return `${name(r.fromTableId)}[${r.fromColumn}] → ${name(r.toTableId)}[${r.toColumn}]`;
  };
  const relationships: Relationship[] = [];
  for (const rel of plan.relationships) {
    const from = tables.find((t) => t.id === rel.fromTableId);
    const to = tables.find((t) => t.id === rel.toTableId);
    const missing = [
      ...(from?.columns.some((c) => c.name === rel.fromColumn) ? [] : [`${from?.name ?? rel.fromTableId}[${rel.fromColumn}]`]),
      ...(to?.columns.some((c) => c.name === rel.toColumn) ? [] : [`${to?.name ?? rel.toTableId}[${rel.toColumn}]`]),
    ];
    if (missing.length) {
      skipped.push({ kind: 'relationship', name: label(rel), missing });
      continue;
    }
    const check = await checkRelationship(engine, tables, rel);
    const verdict = judgeRelationship(tables, [...existing.relationships, ...relationships], rel, check);
    if (!verdict.ok) {
      skipped.push({ kind: 'relationship', name: label(rel), missing: [], reason: verdict.reason });
      continue;
    }
    relationships.push({ ...rel, active: verdict.active });
  }

  // Measure yang tidak dapat dikompilasi terhadap model akhir tidak dipasang (mis. kolom gagal dibentuk).
  const measures: Measure[] = [];
  const model = () => ({ tables, relationships: [...existing.relationships, ...relationships], measures: [...existing.measures, ...measures] });
  for (const m of plan.measures) {
    try {
      new MeasureCompiler({ ...model(), measures: [...model().measures, m] }).compileMeasure(m);
      measures.push(m);
    } catch (e) {
      skipped.push({ kind: 'measure', name: m.name, missing: [], reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { tables, relationships, measures, issues, skipped };
}

/**
 * Mengembalikan tabel fisik ke keadaan sebelum penerapan: tabel baru dibuang, data mentah yang dipisahkan
 * dikembalikan ke nama semula, dan tabel lama yang sempat dibangun ulang dimaterialisasi dengan metadata lama.
 */
async function rollback(engine: MaterializeEngine, plan: TemplatePlan, before: TableMeta[], separated: Array<{ sqlName: string; raw: string }>, affected: Set<string>): Promise<void> {
  const ignore = () => undefined;
  for (const id of plan.created) {
    const t = plan.tables.find((x) => x.id === id);
    if (t) await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(t.sqlName)}`).catch(ignore);
  }
  for (const s of separated) {
    await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(s.sqlName)}`).catch(ignore);
    await engine.exec(`ALTER TABLE ${quoteIdent(s.raw)} RENAME TO ${quoteIdent(s.sqlName)}`).catch(ignore);
  }
  const restored = new Set(separated.map((s) => s.sqlName));
  for (const id of dependencyOrder(before).order) {
    const meta = before.find((t) => t.id === id);
    if (!meta || !affected.has(id) || restored.has(meta.sqlName)) continue;
    await materializeTable(engine, meta, before).catch(ignore);
  }
}
