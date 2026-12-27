/**
 * Membandingkan dua versi laporan: apa yang ditambah, dihapus, dan diubah, dalam kata yang dapat dibaca siapa pun.
 * Dipakai sebelum menerbitkan (apakah yang berubah memang yang dimaksud) dan sebagai catatan perubahan.
 */
import type { TFunction } from '../i18n';
import type { ModelSnapshot } from '../model/types';
import { withNames } from './liveText';
import type { FieldRef, FilterCard, Page, VisualConfig } from './types';

export interface VersionContent {
  model: ModelSnapshot;
  report: { pages: Page[]; filters?: FilterCard[] };
  /** Banyaknya baris data tertanam (kunci: id tabel); tanpa data dipakai jumlah baris yang tercatat. */
  data?: Record<string, { rows: number }>;
}

export type VersionArea = 'page' | 'visual' | 'measure' | 'table' | 'relation' | 'rule' | 'role' | 'filter';

export interface VersionDetail {
  what: string;
  from?: string;
  to?: string;
}

export interface VersionChange {
  area: VersionArea;
  kind: 'added' | 'removed' | 'changed';
  name: string;
  /** Halaman tempat visual itu berada. */
  page?: string;
  details: VersionDetail[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Pasangan lama dan baru: menurut id, lalu menurut nama bagi yang id-nya tidak ditemukan. */
function pairs<T extends { id: string }>(before: T[], after: T[], name: (x: T) => string): Array<[T | undefined, T | undefined]> {
  const left = new Map(before.map((x) => [x.id, x]));
  const out: Array<[T | undefined, T | undefined]> = [];
  const open: T[] = [];
  for (const b of after) {
    const a = left.get(b.id);
    if (a) {
      left.delete(b.id);
      out.push([a, b]);
    } else open.push(b);
  }
  for (const b of open) {
    const a = [...left.values()].find((x) => name(x) && name(x).toLowerCase() === name(b).toLowerCase());
    if (a) left.delete(a.id);
    out.push([a, b]);
  }
  return [...out, ...[...left.values()].map((a): [T, undefined] => [a, undefined])];
}

export function compareVersions(before: VersionContent, after: VersionContent, t: TFunction, locale: string): VersionChange[] {
  const out: VersionChange[] = [];
  const number = (n: number) => new Intl.NumberFormat(locale).format(n);
  const say = (what: string, from: string | undefined, to: string | undefined): VersionDetail[] => ((from ?? '') === (to ?? '') ? [] : [{ what, from: from ?? '', to: to ?? '' }]);
  const push = <T,>(area: VersionArea, list: Array<[T | undefined, T | undefined]>, name: (x: T) => string, details: (a: T, b: T) => VersionDetail[], page?: string) => {
    for (const [a, b] of list) {
      if (a && b) {
        const d = details(a, b);
        if (d.length) out.push({ area, kind: 'changed', name: name(b), ...(page ? { page } : {}), details: d });
      } else out.push({ area, kind: b ? 'added' : 'removed', name: name((b ?? a)!), ...(page ? { page } : {}), details: [] });
    }
  };

  const fieldName = (model: ModelSnapshot) => (f: FieldRef): string => {
    if (f.kind === 'measure') return model.measures.find((m) => m.id === f.measureId)?.name ?? f.measureId;
    const table = model.tables.find((x) => x.id === f.tableId)?.name ?? f.tableId;
    return `${table}[${f.column}]${f.kind === 'aggregate' ? ` (${t(`agg.${f.agg}`)})` : f.datePart ? ` (${t(`datePart.${f.datePart}`)})` : ''}`;
  };
  const filterText = (model: ModelSnapshot) => (c: FilterCard) => {
    const f = c.filter;
    const values = f.kind === 'basic' ? `${f.mode === 'exclude' ? '≠ ' : ''}${f.values.slice(0, 6).map((v) => String(v ?? '')).join(', ')}${f.values.length > 6 ? ` +${f.values.length - 6}` : ''}` : f.kind === 'range' ? `${f.min ?? ''} … ${f.max ?? ''}` : t(`cmpv.filter.${f.kind}`);
    return `${fieldName(model)({ kind: 'column', ...c.field })}: ${values}`;
  };
  const filters = (a: FilterCard[] | undefined, b: FilterCard[] | undefined) => say(t('cmpv.filters'), (a ?? []).map(filterText(before.model)).join('; '), (b ?? []).map(filterText(after.model)).join('; '));

  // Model
  const rows = (v: VersionContent, id: string) => v.data?.[id]?.rows ?? v.model.tables.find((x) => x.id === id)?.rowCount ?? 0;
  push('table', pairs(before.model.tables, after.model.tables, (x) => x.name), (x) => x.name, (a, b) => {
    const [old, now] = [rows(before, a.id), rows(after, b.id)];
    const added = b.columns.filter((c) => !a.columns.some((x) => x.name === c.name)).map((c) => c.name);
    const gone = a.columns.filter((c) => !b.columns.some((x) => x.name === c.name)).map((c) => c.name);
    const types = b.columns.flatMap((c) => {
      const o = a.columns.find((x) => x.name === c.name);
      return o && o.dataType !== c.dataType ? [`${c.name}: ${t(`type.${o.dataType}`)} → ${t(`type.${c.dataType}`)}`] : [];
    });
    return [
      ...say(t('cmpv.name'), a.name, b.name),
      ...(old && now ? say(t('cmpv.rows'), number(old), number(now)) : []),
      ...(added.length ? [{ what: t('cmpv.columnsAdded'), to: added.join(', ') }] : []),
      ...(gone.length ? [{ what: t('cmpv.columnsRemoved'), from: gone.join(', ') }] : []),
      ...(types.length ? [{ what: t('cmpv.types'), to: types.join('; ') }] : []),
      ...(same(a.steps ?? [], b.steps ?? []) ? [] : [{ what: t('cmpv.steps'), from: number(a.steps?.length ?? 0), to: number(b.steps?.length ?? 0) }]),
    ];
  });
  push('measure', pairs(before.model.measures, after.model.measures, (x) => x.name), (x) => x.name, (a, b) => [
    ...say(t('cmpv.name'), a.name, b.name),
    ...say(t('cmpv.formula'), a.expression, b.expression),
    ...say(t('cat.description'), a.description, b.description),
    ...(same(a.format, b.format) ? [] : [{ what: t('cmpv.format') }]),
    ...(same(a.parameter, b.parameter) && same(a.smallest, b.smallest) ? [] : [{ what: t('cmpv.settings') }]),
  ]);
  const relation = (model: ModelSnapshot) => (r: ModelSnapshot['relationships'][number]) => {
    const table = (id: string) => model.tables.find((x) => x.id === id)?.name ?? id;
    return `${table(r.fromTableId)}[${r.fromColumn}] → ${table(r.toTableId)}[${r.toColumn}]`;
  };
  // Relasi dikenali dari kolomnya, bukan dari id-nya.
  const [oldLinks, newLinks] = [before.model.relationships.map((r) => ({ r, name: relation(before.model)(r) })), after.model.relationships.map((r) => ({ r, name: relation(after.model)(r) }))];
  for (const x of newLinks) {
    const o = oldLinks.find((y) => y.name === x.name);
    if (!o) out.push({ area: 'relation', kind: 'added', name: x.name, details: [] });
    else if (o.r.active !== x.r.active) out.push({ area: 'relation', kind: 'changed', name: x.name, details: [{ what: t(x.r.active ? 'cmpv.on' : 'cmpv.off') }] });
  }
  for (const o of oldLinks) if (!newLinks.some((x) => x.name === o.name)) out.push({ area: 'relation', kind: 'removed', name: o.name, details: [] });
  const [g0, g1] = [before.model.govern, after.model.govern];
  const ruleName = (model: ModelSnapshot) => (r: { tableId: string; column?: string; measureId?: string; kind: string }) => `${r.measureId ? (model.measures.find((x) => x.id === r.measureId)?.name ?? r.measureId) : `${model.tables.find((x) => x.id === r.tableId)?.name ?? r.tableId}${r.column ? `[${r.column}]` : ''}`}: ${t(`q.kind.${r.kind as 'unique'}`).toLowerCase()}`;
  push('rule', pairs(g0?.rules ?? [], g1?.rules ?? [], () => ''), (r) => ruleName(after.model)(r), (a, b) => (same(a, b) ? [] : [{ what: t('cmpv.settings') }]));
  push('role', pairs(g0?.roles ?? [], g1?.roles ?? [], (x) => x.name), (x) => x.name, (a, b) => [...say(t('cmpv.name'), a.name, b.name), ...(same(a.rules, b.rules) ? [] : [{ what: t('cmpv.settings') }])]);

  // Laporan
  for (const d of filters(before.report.filters, after.report.filters)) out.push({ area: 'filter', kind: 'changed', name: t('cmpv.wholeReport'), details: [d] });
  const title = (v: VisualConfig) => withNames(v.title?.trim() || (v.type === 'text' ? v.options.text?.heading ?? '' : '')).slice(0, 80) || t(`vt.${v.type}`);
  const pages = pairs(before.report.pages, after.report.pages, (p) => p.name);
  push('page', pages, (p) => p.name, (a, b) => [...say(t('cmpv.name'), a.name, b.name), ...filters(a.filters, b.filters)]);
  const moved = before.report.pages.map((p) => p.id).filter((id) => after.report.pages.some((p) => p.id === id));
  const now = after.report.pages.map((p) => p.id).filter((id) => moved.includes(id));
  if (!same(moved, now)) out.push({ area: 'page', kind: 'changed', name: t('cmpv.order'), details: [{ what: t('cmpv.order'), to: after.report.pages.map((p) => p.name).join(', ') }] });
  const all = (list: Page[]) => list.flatMap((p) => p.visuals.map((v) => ({ ...v, page: p })));
  const partner = new Map(pages.flatMap(([a, b]) => (a && b ? [[a.id, b.id]] : [])));
  const kept = new Set(partner.values());
  for (const [a, b] of pairs(all(before.report.pages), all(after.report.pages), (v) => (v.title ? `${v.page.name}/${v.title}` : ''))) {
    // Visual di halaman yang seluruhnya baru atau dihapus sudah diwakili halamannya.
    if (!a && b && !kept.has(b.page.id)) continue;
    if (!b && a && !partner.has(a.page.id)) continue;
    push('visual', [[a, b]], title, (x, y) => {
      const wells = [...new Set([...Object.keys(x.fields), ...Object.keys(y.fields)])] as Array<keyof VisualConfig['fields']>;
      const { text: _a, subtitle: s0, ...o0 } = x.options;
      const { text: _b, subtitle: s1, ...o1 } = y.options;
      const changed = [...new Set([...Object.keys(o0), ...Object.keys(o1)])].filter((k) => !same(o0[k as keyof typeof o0], o1[k as keyof typeof o1]));
      return [
        ...(partner.get(x.page.id) === y.page.id ? [] : [{ what: t('cmpv.movedPage'), from: x.page.name, to: y.page.name }]),
        ...say(t('opt.title'), x.title, y.title),
        ...say(t('cmpv.text'), [x.options.text?.heading, x.options.text?.body].filter(Boolean).join(' / '), [y.options.text?.heading, y.options.text?.body].filter(Boolean).join(' / ')),
        ...say(t('opt.subtitle'), s0, s1),
        ...say(t('cmpv.kind'), t(`vt.${x.type}`), t(`vt.${y.type}`)),
        ...wells.flatMap((w) => say(t('cmpv.fields'), (x.fields[w] ?? []).map(fieldName(before.model)).join(', '), (y.fields[w] ?? []).map(fieldName(after.model)).join(', '))),
        ...filters(x.filters, y.filters),
        ...(same(x.layout, y.layout) ? [] : [{ what: t('cmpv.place') }]),
        ...(changed.length || !same(x.conditionalFormats ?? [], y.conditionalFormats ?? []) ? [{ what: t('cmpv.settings') }] : []),
      ];
    }, (b ?? a)!.page.name);
  }
  return out;
}

const SIGN = { added: '+', removed: '−', changed: '~' } as const;

/** Catatan perubahan sebagai Markdown, untuk pull request atau catatan rilis. */
export function changesMarkdown(changes: VersionChange[], title: string, t: TFunction): string {
  const lines = [`# ${title}`, ''];
  for (const area of [...new Set(changes.map((c) => c.area))]) {
    lines.push(`## ${t(`cmpv.area.${area}`)}`, '');
    for (const c of changes.filter((x) => x.area === area)) {
      const details = c.details.map((d) => `  - ${d.what}${d.from !== undefined || d.to !== undefined ? `: ${[d.from, d.to].filter((x) => x !== undefined).map((x) => (x === '' ? t('cmpv.empty') : x)).join(' → ')}` : ''}`);
      lines.push(`- ${SIGN[c.kind]} **${c.name}**${c.page ? ` (${c.page})` : ''}`, ...details);
    }
    lines.push('');
  }
  return lines.join('\n');
}
