import { columnRefText, quoteTableName } from '../engine/measure/compiler';
import { makeSqlTableName } from '../engine/sql';
import { CALENDAR_TEXT, calendarColumns } from '../engine/transform/calendar';
import { physicalNames } from '../engine/transform/materialize';
import type { TransformStep, TypeChange } from '../engine/transform/types';
import type { ColumnMeta, DataType, Measure, Relationship, TableMeta } from '../model/types';
import type { ConditionalFormat, FieldRef, FilterCard, GridLayout, Page, VisualConfig, VisualType, WellId } from '../report/types';
import { VISUALS } from '../visuals/registry';
import { categoryKey, columnAvailability, type CategoryValue, type ColumnCheck } from './validate';
import type { TemplateDef, TemplateFieldRef, TemplateLocale, TemplateMapping, TemplateTable } from './types';

/**
 * Rencana penerapan template (murni, dapat diuji tanpa engine). Hasilnya adalah daftar tabel model yang
 * baru (tabel pengguna yang diberi langkah transformasi tambahan, tabel dimensi turunan, tabel tanggal),
 * relasi, measure, dan halaman laporan. Rujukan yang tidak tersedia (tabel/kolom opsional yang tidak
 * dipetakan) membuat measure atau visual yang memakainya tidak dibuat; semuanya dicatat di `skipped`.
 *
 * Tabel pengguna diubah di tempat (tidak disalin) agar data besar tidak tersimpan dua kali: langkah template
 * ditambahkan sesudah langkah yang sudah ada dan diberi label, kolom yang dipetakan diganti nama dan tipenya,
 * dan tabel diberi nama tabel template. Kolom pengguna lain tetap ada.
 */

export interface PlanInput {
  tpl: TemplateDef;
  mapping: TemplateMapping;
  columns: ColumnCheck[];
  categories: Record<string, CategoryValue[]>;
  tables: TableMeta[];
  relationships: Relationship[];
  measures: Measure[];
  /** Nama halaman yang sudah ada (agar nama halaman template unik). */
  pageNames: string[];
  newId(prefix: string): string;
}

export interface SkippedItem {
  kind: 'measure' | 'visual' | 'page' | 'relationship';
  name: string;
  /** Halaman dan jenis visual (untuk visual). */
  page?: string;
  visualType?: VisualType;
  /** Rujukan yang tidak tersedia, mis. "Penjualan[kode_pelanggan]". */
  missing: string[];
  /** Alasan lain (kode verdict relasi atau pesan galat measure). */
  reason?: string;
}

export interface TemplatePlan {
  /** Seluruh tabel model sesudah penerapan (urutan: tabel lama, lalu tabel baru). */
  tables: TableMeta[];
  /** Tabel pengguna yang mendapat langkah tambahan. */
  modified: string[];
  /** Tabel baru (dimensi turunan dan tabel tanggal). */
  created: string[];
  relationships: Relationship[];
  measures: Measure[];
  pages: Page[];
  skipped: SkippedItem[];
  /** Id tabel model per id tabel template (hanya tabel yang tersedia). */
  tableIds: Record<string, string>;
}

const SUFFIX: Record<TemplateLocale, string> = { id: 'asal', en: 'original' };

function uniqueName(base: string, taken: Iterable<string>): string {
  const set = new Set([...taken].map((x) => x.toLowerCase()));
  if (!set.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!set.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`;
}

function literal(value: string, type: DataType): string {
  if ((type === 'integer' || type === 'decimal') && value.trim() !== '' && Number.isFinite(Number(value))) return value;
  if (type === 'boolean' && /^(true|false)$/i.test(value)) return value.toUpperCase();
  return `"${value.replace(/"/g, '""')}"`;
}

const bracket = (name: string) => `[${name.replace(/]/g, ']]')}]`;

/** Langkah "Ubah tipe" untuk kolom template yang dipetakan ke kolom pengguna bertipe lain. */
function typeChanges(def: TemplateTable, columns: TemplateTable['columns'], check: (t: string, c: string) => ColumnCheck | undefined, target: (c: string) => string): TypeChange[] {
  const changes: TypeChange[] = [];
  for (const c of columns) {
    const ch = check(def.id, c.id);
    if (ch?.state !== 'mapped' || ch.fit !== 'convert' || c.categories) continue;
    const column = target(c.id);
    if (c.type === 'date') changes.push({ column, to: 'date', ...(ch.dateFormat ? { dateFormat: ch.dateFormat } : {}) });
    else if (c.type === 'number') changes.push({ column, to: 'decimal', ...(ch.number ? { number: ch.number } : {}) });
    else changes.push({ column, to: 'text' });
  }
  return changes;
}

interface TableOut {
  /** Id tabel model. */
  id: string;
  name: string;
  /** Nama akhir kolom template di tabel model. */
  cols: Map<string, string>;
  /** Nama akhir kolom pengguna (tabel pengguna yang diubah di tempat). */
  userFinal?: (userColumn: string) => string;
}

export function planTemplate(input: PlanInput): TemplatePlan {
  const { tpl, mapping } = input;
  const L = mapping.locale;
  const skipped: SkippedItem[] = [];
  const out = new Map<string, TableOut>();
  let tables = input.tables.map((t) => ({ ...t }));
  const modified: string[] = [];
  const created: string[] = [];
  const check = (table: string, column: string) => input.columns.find((c) => c.table === table && c.column === column);
  const label = (text: string) => `${tpl.name[L]}: ${text}`;
  const stepLabels: Record<TemplateLocale, { rename: string; type: string; category: (c: string) => string; derive: (c: string) => string; key: string; group: string }> = {
    id: {
      rename: 'ganti nama kolom sesuai template',
      type: 'ubah tipe kolom sesuai template',
      category: (c) => `kategori ${c}`,
      derive: (c) => `kolom ${c}`,
      key: 'buang baris tanpa kunci',
      group: 'satu baris per kunci',
    },
    en: {
      rename: 'rename columns to the template',
      type: 'change column types to the template',
      category: (c) => `${c} category`,
      derive: (c) => `${c} column`,
      key: 'remove rows without a key',
      group: 'one row per key',
    },
  };
  const SL = stepLabels[L];
  const step = (params: TransformStep extends infer S ? (S extends { id: string; enabled: boolean; label?: string } ? Omit<S, 'id' | 'enabled' | 'label'> : never) : never, text: string): TransformStep =>
    ({ ...params, id: input.newId('step'), enabled: true, label: label(text) }) as TransformStep;

  // Tabel template bersumber tabel pengguna: fakta dahulu, lalu dimensi.
  const ordered = [...tpl.tables.filter((t) => t.role === 'fact'), ...tpl.tables.filter((t) => t.role === 'dimension')];
  const takenNames = () => tables.map((t) => t.name);

  for (const def of ordered) {
    const choice = mapping.tables[def.id];
    if (!choice || choice.source.kind !== 'table') continue;
    const userTableId = choice.source.userTableId;
    const user = tables.find((t) => t.id === userTableId);
    if (!user) continue;
    const avail = columnAvailability(def, (c) => check(def.id, c)?.state === 'mapped');
    const target = (c: string) => def.columns.find((x) => x.id === c)!.name[L];
    const userCols: ColumnMeta[] = user.columns;
    // Kolom pengguna yang diganti nama menjadi kolom template (kolom kategori tidak: kolom barunya ditambahkan).
    const renames = new Map<string, string>();
    for (const c of def.columns) {
      const ch = check(def.id, c.id);
      if (ch?.state !== 'mapped' || !ch.userColumn || c.categories) continue;
      renames.set(ch.userColumn, target(c.id));
    }
    const targets = new Set(def.columns.filter((c) => avail.get(c.id)?.state !== 'missing').map((c) => target(c.id).toLowerCase()));
    // Kolom pengguna lain yang namanya bertabrakan dengan nama kolom template diberi akhiran.
    const finalNames = new Set<string>();
    for (const u of userCols) if (renames.has(u.name)) finalNames.add(renames.get(u.name)!.toLowerCase());
    for (const u of userCols) {
      if (renames.has(u.name)) continue;
      let name = u.name;
      if (targets.has(name.toLowerCase())) {
        name = uniqueName(`${u.name} (${SUFFIX[L]})`, [...finalNames, ...userCols.map((x) => x.name)]);
        renames.set(u.name, name);
      }
      finalNames.add(name.toLowerCase());
    }
    const steps: TransformStep[] = [];
    const renameList = [...renames].filter(([from, to]) => from !== to).map(([from, to]) => ({ from, to }));
    if (renameList.length) steps.push(step({ kind: 'renameColumns', renames: renameList }, SL.rename));
    const finalOf = (u: string) => renames.get(u) ?? u;

    // Konversi tipe kolom yang dipetakan.
    const changes = typeChanges(def, def.columns, check, target);
    if (changes.length) steps.push(step({ kind: 'changeType', changes }, SL.type));

    // Kolom kategori: nilai pengguna → teks kategori template (nilai lain menjadi BLANK).
    for (const c of def.columns) {
      const ch = check(def.id, c.id);
      if (ch?.state !== 'mapped' || !ch.userColumn || !c.categories) continue;
      const src = userCols.find((u) => u.name === ch.userColumn)!;
      const values = (input.categories[categoryKey(def.id, c.id)] ?? []).filter((v) => v.category);
      const cases = values.flatMap((v) => [literal(v.value, src.dataType), `"${c.categories!.find((k) => k.id === v.category)!.label[L].replace(/"/g, '""')}"`]);
      const expression = cases.length ? `SWITCH(${bracket(finalOf(src.name))}, ${cases.join(', ')}, BLANK())` : 'BLANK()';
      steps.push(step({ kind: 'addColumn', name: target(c.id), expression }, SL.category(target(c.id))));
    }

    // Kolom turunan, sesudah kolom yang dibutuhkannya.
    const pending = def.columns.filter((c) => avail.get(c.id)?.state === 'derived');
    const done = new Set(def.columns.filter((c) => avail.get(c.id)?.state === 'mapped').map((c) => c.id));
    while (pending.length) {
      const i = pending.findIndex((c) => c.derive![avail.get(c.id)!.deriveIndex!]!.needs.every((n) => done.has(n)));
      if (i < 0) break;
      const c = pending.splice(i, 1)[0]!;
      const rule = c.derive![avail.get(c.id)!.deriveIndex!]!;
      const expression = rule.expression.replace(/\{([A-Za-z0-9_]+)\}/g, (_, id: string) => bracket(target(id)));
      steps.push(step({ kind: 'addColumn', name: target(c.id), expression }, SL.derive(target(c.id))));
      done.add(c.id);
    }

    const name = uniqueName(def.name[L], takenNames().filter((n) => n !== user.name));
    const hidden = def.columns.filter((c) => c.hidden && avail.get(c.id)?.state !== 'missing').map((c) => target(c.id));
    tables = tables.map((t) =>
      t.id === userTableId
        ? {
            ...t,
            name,
            steps: [...(t.steps ?? []), ...steps],
            ...(hidden.length ? { hiddenColumns: [...new Set([...(t.hiddenColumns ?? []).map(finalOf), ...hidden])] } : {}),
          }
        : t,
    );
    if (steps.length || name !== user.name) modified.push(userTableId);
    out.set(def.id, {
      id: userTableId,
      name,
      cols: new Map(def.columns.filter((c) => avail.get(c.id)?.state !== 'missing').map((c) => [c.id, target(c.id)])),
      userFinal: finalOf,
    });
  }

  // Dimensi yang dibentuk dari tabel fakta: tabel turunan (buang kunci kosong, group by kunci).
  for (const def of ordered) {
    const choice = mapping.tables[def.id];
    if (!choice || choice.source.kind !== 'fromFact' || !def.fromFact || !def.key) continue;
    const fact = out.get(def.fromFact.table);
    const factKey = fact?.cols.get(def.fromFact.factKey);
    if (!fact || !factKey) {
      skipped.push({ kind: 'relationship', name: def.name[L], missing: [`${tpl.tables.find((t) => t.id === def.fromFact!.table)?.name[L]}[${def.fromFact.factKey}]`] });
      continue;
    }
    const target = (c: string) => def.columns.find((x) => x.id === c)!.name[L];
    const attrs = def.columns.filter((c) => c.id !== def.key && check(def.id, c.id)?.state === 'mapped');
    const steps: TransformStep[] = [
      step({ kind: 'removeRows', mode: 'blankInColumns', columns: [factKey] }, SL.key),
      step(
        {
          kind: 'groupBy',
          keys: [factKey],
          aggregations: attrs.map((c) => ({ name: target(c.id), op: 'max' as const, column: fact.userFinal!(check(def.id, c.id)!.userColumn!) })),
        },
        SL.group,
      ),
    ];
    if (factKey !== target(def.key)) steps.push(step({ kind: 'renameColumns', renames: [{ from: factKey, to: target(def.key) }] }, SL.rename));
    const attrChanges = typeChanges(def, attrs, check, target);
    if (attrChanges.length) steps.push(step({ kind: 'changeType', changes: attrChanges }, SL.type));
    // Atribut turunan (mis. nama = kode bila kolom nama tidak ada).
    const avail = columnAvailability(def, (c) => c === def.key || attrs.some((a) => a.id === c));
    const derived: string[] = [];
    for (const c of def.columns) {
      const a = avail.get(c.id);
      if (a?.state !== 'derived') continue;
      const rule = c.derive![a.deriveIndex!]!;
      if (!rule.needs.every((n) => n === def.key || attrs.some((x) => x.id === n) || derived.includes(n))) continue;
      const expression = rule.expression.replace(/\{([A-Za-z0-9_]+)\}/g, (_, cid: string) => bracket(target(cid)));
      steps.push(step({ kind: 'addColumn', name: target(c.id), expression }, SL.derive(target(c.id))));
      derived.push(c.id);
    }
    const id = input.newId('tbl');
    const name = uniqueName(def.name[L], takenNames());
    tables.push({
      id,
      name,
      sqlName: makeSqlTableName(name, physicalNames(tables)),
      columns: [],
      rowCount: 0,
      source: { format: 'derived', fileName: '', baseTableId: fact.id },
      steps,
      ...(def.columns.some((c) => c.hidden && (c.id === def.key || attrs.includes(c))) ? { hiddenColumns: def.columns.filter((c) => c.hidden && (c.id === def.key || attrs.includes(c))).map((c) => target(c.id)) } : {}),
    });
    created.push(id);
    out.set(def.id, { id, name, cols: new Map([[def.key, target(def.key)], ...[...attrs.map((c) => c.id), ...derived].map((c) => [c, target(c)] as [string, string])]) });
  }

  // Tabel tanggal dari kolom tanggal tabel fakta utama.
  const calText = CALENDAR_TEXT[L].columns;
  const calSource = out.get(tpl.calendar.table);
  const calColumn = calSource?.cols.get(tpl.calendar.column);
  if (calSource && calColumn) {
    const id = input.newId('tbl');
    const name = uniqueName(L === 'id' ? 'Kalender' : 'Calendar', takenNames());
    tables.push({
      id,
      name,
      sqlName: makeSqlTableName(name, physicalNames(tables)),
      columns: calendarColumns(L),
      rowCount: 0,
      source: { format: 'calendar', fileName: '', calendar: { tableId: calSource.id, column: calColumn, fullYears: true, locale: L } },
      steps: [],
      dateTable: { column: calText.date },
      sortBy: { [calText.monthName]: calText.month, [calText.dayName]: calText.dayOfWeek },
    });
    created.push(id);
    out.set('calendar', {
      id,
      name,
      cols: new Map([
        ['date', calText.date],
        ['year', calText.year],
        ['quarter', calText.quarter],
        ['month', calText.month],
        ['monthName', calText.monthName],
        ['yearMonth', calText.yearMonth],
      ]),
    });
  }

  const tableLabel = (t: string) => (t === 'calendar' ? (L === 'id' ? 'Kalender' : 'Calendar') : (tpl.tables.find((x) => x.id === t)?.name[L] ?? t));
  const colLabel = (t: string, c: string) => {
    const def = tpl.tables.find((x) => x.id === t);
    return `${tableLabel(t)}[${def?.columns.find((x) => x.id === c)?.name[L] ?? c}]`;
  };

  // Relasi: fakta → dimensi dan kolom tanggal → tabel tanggal.
  const relationships: Relationship[] = [];
  const rels = [
    ...tpl.relationships,
    ...tpl.calendar.dateColumns.map((d) => ({ from: d, to: { table: 'calendar', column: 'date' } })),
  ];
  for (const r of rels) {
    const from = out.get(r.from.table);
    const to = out.get(r.to.table);
    const fromCol = from?.cols.get(r.from.column);
    const toCol = to?.cols.get(r.to.column);
    if (!from || !to || !fromCol || !toCol) {
      // Relasi ke tabel yang memang tidak dipakai tidak perlu dilaporkan.
      if (from && to) skipped.push({ kind: 'relationship', name: `${tableLabel(r.from.table)} → ${tableLabel(r.to.table)}`, missing: [!fromCol ? colLabel(r.from.table, r.from.column) : colLabel(r.to.table, r.to.column)] });
      continue;
    }
    relationships.push({ id: input.newId('rel'), fromTableId: from.id, fromColumn: fromCol, toTableId: to.id, toColumn: toCol, active: true });
  }

  // Measure: varian pertama yang semua rujukannya tersedia.
  const measureOut = new Map<string, { id: string; name: string }>();
  const measures: Measure[] = [];
  const measureNames = input.measures.map((m) => m.name);
  const resolveExpr = (expr: string): { text: string; missing: string[] } => {
    const missing: string[] = [];
    const text = expr.replace(/\{([tcms]):([A-Za-z0-9_]+)(?:\.([A-Za-z0-9_]+))?\}/g, (_, kind: string, a: string, b?: string) => {
      if (kind === 't') {
        const t = out.get(a);
        if (!t) missing.push(tableLabel(a));
        return t ? quoteTableName(t.name) : '';
      }
      if (kind === 'c') {
        const t = out.get(a);
        const c = t?.cols.get(b!);
        if (!t || !c) missing.push(colLabel(a, b!));
        return t && c ? columnRefText(t.name, c) : '';
      }
      if (kind === 'm') {
        const m = measureOut.get(a);
        if (!m) missing.push(`[${tpl.measures.find((x) => x.id === a)?.name[L] ?? a}]`);
        return m ? bracket(m.name) : '';
      }
      const cat = tpl.tables.flatMap((t) => t.columns.flatMap((c) => c.categories ?? [])).find((k) => k.id === a);
      return `"${(cat?.label[L] ?? a).replace(/"/g, '""')}"`;
    });
    return { text, missing: [...new Set(missing)] };
  };
  for (const m of tpl.measures) {
    let chosen: string | null = null;
    let firstMissing: string[] = [];
    for (const v of m.variants) {
      const r = resolveExpr(v.expression);
      if (!r.missing.length) {
        chosen = r.text;
        break;
      }
      if (!firstMissing.length) firstMissing = r.missing;
    }
    if (chosen === null) {
      skipped.push({ kind: 'measure', name: m.name[L], missing: firstMissing });
      continue;
    }
    const name = uniqueName(m.name[L], measureNames);
    measureNames.push(name);
    const id = input.newId('m');
    const home = out.get(m.table) ?? out.get(tpl.tables.find((t) => t.role === 'fact')!.id)!;
    measures.push({
      id,
      name,
      tableId: home.id,
      expression: chosen,
      format: m.format.kind === 'currency' ? { ...m.format, currency: mapping.currency } : { ...m.format },
      ...(m.description ? { description: m.description[L] } : {}),
      ...(m.hidden ? { hidden: true } : {}),
    });
    measureOut.set(m.id, { id, name });
  }

  // Halaman dan visual.
  const resolveField = (ref: TemplateFieldRef): { ref: FieldRef | null; missing: string } => {
    if (ref.kind === 'measure') {
      const m = measureOut.get(ref.measure);
      return { ref: m ? { kind: 'measure', measureId: m.id } : null, missing: `[${tpl.measures.find((x) => x.id === ref.measure)?.name[L] ?? ref.measure}]` };
    }
    const t = out.get(ref.table);
    const c = t?.cols.get(ref.column);
    return {
      ref: t && c ? { kind: 'column', tableId: t.id, column: c, ...(ref.datePart ? { datePart: ref.datePart } : {}) } : null,
      missing: colLabel(ref.table, ref.column),
    };
  };
  const pages: Page[] = [];
  const pageNames = [...input.pageNames];
  for (const p of tpl.pages) {
    const pageName = uniqueName(p.name[L], pageNames);
    const absent = (p.requires ?? []).filter((t) => !out.has(t));
    if (absent.length) {
      skipped.push({ kind: 'page', name: p.name[L], missing: absent.map(tableLabel) });
      continue;
    }
    const visuals: VisualConfig[] = [];
    const dropped: GridLayout[] = [];
    for (const v of p.visuals) {
      const missing: string[] = [];
      const fields: Partial<Record<WellId, FieldRef[]>> = {};
      for (const [well, refs] of Object.entries(v.fields) as Array<[WellId, TemplateFieldRef[]]>) {
        const resolved = refs.map(resolveField);
        resolved.filter((r) => !r.ref).forEach((r) => missing.push(r.missing));
        const ok = resolved.map((r) => r.ref).filter((r): r is FieldRef => !!r);
        if (ok.length) fields[well] = ok;
      }
      const requiredEmpty = VISUALS[v.type].wells.some((w) => w.required && !fields[w.id]?.length);
      const title = v.title?.[L];
      if (requiredEmpty) {
        skipped.push({ kind: 'visual', name: title ?? '', page: pageName, visualType: v.type, missing: [...new Set(missing)] });
        dropped.push(v.layout);
        continue;
      }
      const cfs: ConditionalFormat[] = [];
      for (const cf of v.conditionalFormats ?? []) {
        const target = resolveField(cf.target).ref;
        const basis = cf.basis ? resolveField(cf.basis).ref : undefined;
        if (target && (!cf.basis || basis)) cfs.push({ ...cf, id: input.newId('cf'), target, ...(basis ? { basis } : {}) } as ConditionalFormat);
      }
      const filters: FilterCard[] = [];
      for (const f of v.filters ?? []) {
        const t = out.get(f.field.table);
        const c = t?.cols.get(f.field.column);
        if (t && c) filters.push({ ...f, id: input.newId('flt'), field: { tableId: t.id, column: c } });
      }
      visuals.push({
        id: input.newId('vis'),
        type: v.type,
        layout: { ...v.layout },
        ...(title ? { title } : {}),
        fields,
        options: structuredClone(v.options ?? VISUALS[v.type].defaultOptions),
        ...(cfs.length ? { conditionalFormats: cfs } : {}),
        ...(filters.length ? { filters } : {}),
      });
    }
    fillRows(visuals.map((v) => v.layout), dropped);
    // Halaman yang hanya berisi slicer/tombol tidak berguna tanpa visual data.
    if (!visuals.some((v) => v.type !== 'slicer' && v.type !== 'button')) {
      skipped.push({ kind: 'page', name: p.name[L], missing: [] });
      continue;
    }
    pageNames.push(pageName);
    pages.push({ id: input.newId('page'), name: pageName, visuals });
  }

  return {
    tables,
    modified,
    created,
    relationships,
    measures,
    pages,
    skipped,
    tableIds: Object.fromEntries([...out].map(([k, v]) => [k, v.id])),
  };
}

/** Tabel template yang tersedia setelah pemetaan (untuk ringkasan dialog). */
export function availableTables(tpl: TemplateDef, mapping: TemplateMapping): TemplateTable[] {
  return tpl.tables.filter((t) => mapping.tables[t.id]?.source.kind && mapping.tables[t.id]!.source.kind !== 'none');
}

const overlaps = (a: GridLayout, b: GridLayout) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Visual yang dilewati meninggalkan celah di barisnya. Visual lain pada baris yang sama (posisi y dan tinggi
 * sama) dilebarkan secara proporsional sampai menutupi rentang baris semula. Bila hasilnya bertumpuk dengan
 * visual lain (mis. visual tinggi dari baris di atasnya), baris itu dibiarkan seperti semula. Mengubah
 * `kept` di tempat.
 */
export function fillRows(kept: GridLayout[], dropped: GridLayout[]): void {
  const rows = new Map<string, GridLayout[]>();
  for (const d of dropped) rows.set(`${d.y}:${d.h}`, [...(rows.get(`${d.y}:${d.h}`) ?? []), d]);
  for (const gaps of rows.values()) {
    const { y, h } = gaps[0]!;
    const row = kept.filter((l) => l.y === y && l.h === h).sort((a, b) => a.x - b.x);
    if (!row.length) continue;
    const all = [...row, ...gaps];
    const start = Math.min(...all.map((l) => l.x));
    const span = Math.max(...all.map((l) => l.x + l.w)) - start;
    const total = row.reduce((s, l) => s + l.w, 0);
    const before = row.map((l) => ({ ...l }));
    let x = start;
    row.forEach((l, i) => {
      const w = i === row.length - 1 ? start + span - x : Math.max(2, Math.round((l.w / total) * span));
      Object.assign(l, { x, w });
      x += w;
    });
    const others = kept.filter((l) => !row.includes(l));
    if (row.some((l) => others.some((o) => overlaps(l, o)))) row.forEach((l, i) => Object.assign(l, before[i]));
  }
}
