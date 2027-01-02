import type { TFunction } from '../i18n';
import type { ModelSnapshot } from '../model/types';
import { withNames } from '../report/liveText';
import type { Page } from '../report/types';
import { reach, type Lineage } from './lineage';
import { columnKey, EMPTY_GOVERNANCE, measureKey, tableKey, type CatalogEntry } from './types';
import { ruleText, ruleWhere } from './words';

export interface CatalogItem {
  id: string;
  kind: 'table' | 'column' | 'measure';
  name: string;
  /** Nama tabel pemilik (kolom, measure). */
  owner: string;
  type: string;
  formula?: string;
  /** Kolom: tabel dan nama aslinya, serta namanya di grafik. */
  column?: { tableId: string; name: string; label: string };
  entry: CatalogEntry;
}

/** Semua yang dapat diberi keterangan: per tabel, lalu measure dan kolomnya. Keterangan measure ikut dibaca. */
export function catalogItems(model: ModelSnapshot): CatalogItem[] {
  const entries = (model.govern ?? EMPTY_GOVERNANCE).entries;
  const out: CatalogItem[] = [];
  for (const t of model.tables) {
    out.push({ id: tableKey(t.id), kind: 'table', name: t.name, owner: '', type: '', entry: entries[tableKey(t.id)] ?? {} });
    for (const m of model.measures.filter((x) => x.tableId === t.id)) {
      const entry = entries[measureKey(m.id)] ?? {};
      out.push({ id: measureKey(m.id), kind: 'measure', name: m.name, owner: t.name, type: '', formula: m.expression, entry: { ...(m.description ? { description: m.description } : {}), ...entry } });
    }
    for (const c of t.columns) out.push({ id: columnKey(t.id, c.name), kind: 'column', name: c.name, owner: t.name, type: c.sqlType.toLowerCase(), column: { tableId: t.id, name: c.name, label: t.labels?.[c.name] ?? '' }, entry: entries[columnKey(t.id, c.name)] ?? {} });
  }
  return out;
}

const cell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const usedOn = (lineage: Lineage, id: string) => [...reach(lineage, id, 'down')].filter((x) => x.startsWith('page:')).map((x) => lineage.nodes.get(x)!.name);

export function catalogCsv(model: ModelSnapshot, lineage: Lineage, t: TFunction): string {
  const head = [t('cat.kind.table'), t('q.f.kind'), t('cat.kind.measure'), t('cat.description'), t('cat.owner'), t('cat.status'), t('cat.sensitivity'), t('cat.formula'), t('cat.used')];
  head[1] = 'kind';
  head[2] = 'name';
  const rows = catalogItems(model).map((i) => [i.owner || i.name, t(`cat.kind.${i.kind}`), i.name, i.entry.description ?? '', i.entry.owner ?? '', i.entry.status ? t(`cat.status.${i.entry.status}`) : '', i.entry.sensitivity ? t(`cat.sensitivity.${i.entry.sensitivity}`) : '', i.formula ?? '', usedOn(lineage, i.id).join('; ')]);
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Dokumentasi satu berkas: halaman, measure beserta artinya, tabel, relasi, dan aturan. Dapat dicetak. */
export function catalogHtml(model: ModelSnapshot, pages: Page[], lineage: Lineage, t: TFunction, locale: string): string {
  const items = catalogItems(model);
  const g = model.govern ?? EMPTY_GOVERNANCE;
  const row = (cells: string[], tag = 'td') => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
  const table = (head: string[], rows: string[][]) => (rows.length ? `<table>${row(head.map(esc), 'th')}${rows.map((r) => row(r)).join('')}</table>` : '');
  const measures = items.filter((i) => i.kind === 'measure');
  const name = (id: string) => model.tables.find((x) => x.id === id)?.name ?? '?';
  return `<!doctype html><html lang="${locale.slice(0, 2)}"><meta charset="utf-8"><title>${esc(t('gov.catalog'))}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:40px auto;padding:0 20px;color:#1c1b1a}h1{font-size:28px}h2{margin-top:36px;font-size:20px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}code{font-size:13px;white-space:pre-wrap}</style>
<h1>${esc(t('gov.catalog'))}</h1>
<h2>${esc(t('cat.kind.measure'))}</h2>${table([t('cat.kind.measure'), t('cat.description'), t('cat.formula'), t('cat.used')], measures.map((i) => [`<b>${esc(i.name)}</b>${i.entry.status ? `<br>${esc(t(`cat.status.${i.entry.status}`))}` : ''}`, esc(i.entry.description ?? ''), `<code>${esc(i.formula ?? '')}</code>`, esc(usedOn(lineage, i.id).join(', '))]))}
<h2>${esc(t('gov.quality'))}</h2>${table([t('q.col.where'), t('q.col.rule'), t('q.col.level')], g.rules.map((r) => [esc(ruleWhere(r, model)), esc(ruleText(r, model, t, locale)), esc(t(`q.level.${r.level}`))]))}
${model.tables.map((x) => `<h2>${esc(x.name)}</h2><p>${esc(g.entries[tableKey(x.id)]?.description ?? '')}</p>${table([t('cat.kind.column'), 'type', t('cat.description')], items.filter((i) => i.kind === 'column' && i.owner === x.name).map((i) => [esc(i.name), esc(i.type), esc(i.entry.description ?? '')]))}`).join('')}
<h2>${esc(t('gov.lineage'))}</h2>${table(['from', 'to'], model.relationships.map((r) => [esc(`${name(r.fromTableId)}[${r.fromColumn}]`), esc(`${name(r.toTableId)}[${r.toColumn}]`)]))}
<h2>${esc(t('cat.kind.page'))}</h2>${table([t('cat.kind.page'), t('cat.kind.visual')], pages.map((p) => [esc(p.name), esc(p.visuals.flatMap((v) => (v.title ? [withNames(v.title)] : [])).join(', '))]))}
</html>`;
}
