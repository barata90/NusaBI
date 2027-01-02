import { RULE_KINDS } from '../govern/quality';
import { STEP_KINDS } from '../engine/transform/types';
import type { ModelSnapshot } from '../model/types';
import { VISUALS } from '../visuals/registry';
import { LATEST_REPORT_VERSION, migrateReport } from './migrate';
import { isGeoCollection } from '../visuals/geo';
import type { Bookmark, FilterCard, GeoAsset, Page, ThemeSettings, VisualType } from './types';
import { bytesToBase64 } from './base64';
import { FORECAST_FAMILIES, INTERVAL_LEVELS } from '../forecast/select';

/**
 * Format file laporan `.nusabi.json`. Berisi model (tabel + sumber + tipe kolom), relasi,
 * measure, halaman/visual, tema, dan opsional data tertanam (Arrow IPC → gzip → base64).
 */
export const REPORT_FORMAT = 'nusabi-report';
export const REPORT_VERSION = LATEST_REPORT_VERSION;
export const REPORT_EXTENSION = '.nusabi.json';

export interface EmbeddedTable {
  encoding: 'arrow-ipc-stream+gzip+base64';
  rows: number;
  payload: string;
}

export interface ReportFile {
  format: typeof REPORT_FORMAT;
  version: number;
  app: string;
  savedAt: string;
  name: string;
  model: ModelSnapshot;
  report: { pages: Page[]; theme: ThemeSettings; bookmarks?: Bookmark[]; geo?: GeoAsset[]; filters?: FilterCard[]; glossary?: Record<string, string> };
  data?: Record<string, EmbeddedTable>;
}

export class ReportFormatError extends Error {
  constructor(
    readonly reason: string,
    readonly newerVersion?: number,
  ) {
    super(reason);
    this.name = 'ReportFormatError';
  }
}

type Json = unknown;

function isObj(v: Json): v is Record<string, Json> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function expect(cond: boolean, path: string, what: string): void {
  if (!cond) throw new ReportFormatError(`${path}: ${what}`);
}

const str = (v: Json, path: string) => expect(typeof v === 'string', path, 'expected string');
const num = (v: Json, path: string) => expect(typeof v === 'number' && Number.isFinite(v), path, 'expected number');
const arr = (v: Json, path: string) => expect(Array.isArray(v), path, 'expected array');
const obj = (v: Json, path: string) => expect(isObj(v), path, 'expected object');

const SQL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const CF_KINDS = ['rules', 'gradient', 'dataBar', 'icons'];
const CF_COLORS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'purple', 'gray'];
const CF_ICONS = ['up', 'right', 'down', 'circle', 'diamond', 'square', 'triangle', 'check', 'warning', 'cross', 'star', 'flag'];
const CF_OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between', 'contains', 'notContains', 'blank', 'notBlank'];
const BUTTON_ICONS = ['none', 'arrowLeft', 'arrowRight', 'home', 'bookmark', 'filterOff', 'info'];
const BUTTON_STYLES = ['primary', 'secondary', 'outline', 'ghost'];
const BUTTON_ACTIONS = ['none', 'page', 'bookmark', 'back', 'clearFilters'];

const oneOf = (v: Json, list: string[], path: string) => expect(typeof v === 'string' && list.includes(v), path, `expected one of ${list.join('|')}`);

function fieldRef(v: Json, path: string): void {
  obj(v, path);
  const r = v as Record<string, Json>;
  oneOf(r.kind, ['column', 'measure', 'aggregate'], `${path}.kind`);
  if (r.kind === 'measure') str(r.measureId, `${path}.measureId`);
  else {
    str(r.tableId, `${path}.tableId`);
    str(r.column, `${path}.column`);
  }
}

function bound(v: Json, path: string): void {
  obj(v, path);
  const b = v as Record<string, Json>;
  oneOf(b.kind, ['auto', 'number'], `${path}.kind`);
  if (b.kind === 'number') num(b.value, `${path}.value`);
}

/** Format kondisional (v4). Kecocokan target/dasar dengan visual diperiksa saat dirender. */
function conditionalFormats(v: Json, path: string): void {
  arr(v, path);
  (v as Json[]).forEach((f, i) => {
    const p = `${path}[${i}]`;
    obj(f, p);
    const ff = f as Record<string, Json>;
    str(ff.id, `${p}.id`);
    fieldRef(ff.target, `${p}.target`);
    if (ff.basis !== undefined) fieldRef(ff.basis, `${p}.basis`);
    oneOf(ff.kind, CF_KINDS, `${p}.kind`);
    if (ff.apply !== undefined) oneOf(ff.apply, ['background', 'font'], `${p}.apply`);
    if (ff.thresholds !== undefined) oneOf(ff.thresholds, ['number', 'percent'], `${p}.thresholds`);
    if (ff.kind === 'rules' || ff.kind === 'icons') {
      arr(ff.rules, `${p}.rules`);
      (ff.rules as Json[]).forEach((r, j) => {
        const rp = `${p}.rules[${j}]`;
        obj(r, rp);
        const rr = r as Record<string, Json>;
        oneOf(rr.op, CF_OPS, `${rp}.op`);
        oneOf(rr.color, CF_COLORS, `${rp}.color`);
        oneOf(rr.icon, CF_ICONS, `${rp}.icon`);
        if (rr.value !== undefined && rr.value !== null) expect(typeof rr.value === 'number' || typeof rr.value === 'string', `${rp}.value`, 'expected number or string');
        if (rr.value2 !== undefined && rr.value2 !== null) num(rr.value2, `${rp}.value2`);
      });
    }
    if (ff.kind === 'gradient') {
      obj(ff.gradient, `${p}.gradient`);
      const g = ff.gradient as Record<string, Json>;
      bound(g.min, `${p}.gradient.min`);
      bound(g.max, `${p}.gradient.max`);
      if (g.mid !== undefined) bound(g.mid, `${p}.gradient.mid`);
      arr(g.colors, `${p}.gradient.colors`);
      expect((g.colors as Json[]).length === 2 || (g.colors as Json[]).length === 3, `${p}.gradient.colors`, 'expected 2 or 3 colors');
      (g.colors as Json[]).forEach((c, j) => oneOf(c, ['neutral', ...CF_COLORS], `${p}.gradient.colors[${j}]`));
      oneOf(g.blank, ['none', 'zero'], `${p}.gradient.blank`);
    }
    if (ff.kind === 'dataBar') {
      obj(ff.bar, `${p}.bar`);
      const b = ff.bar as Record<string, Json>;
      bound(b.min, `${p}.bar.min`);
      bound(b.max, `${p}.bar.max`);
      oneOf(b.positive, CF_COLORS, `${p}.bar.positive`);
      oneOf(b.negative, CF_COLORS, `${p}.bar.negative`);
    }
    if (ff.scope !== undefined) {
      obj(ff.scope, `${p}.scope`);
      for (const k of ['values', 'subtotals', 'totals']) expect(typeof (ff.scope as Record<string, Json>)[k] === 'boolean', `${p}.scope.${k}`, 'expected boolean');
    }
  });
}

function buttonOptions(v: Json, path: string): void {
  obj(v, path);
  const b = v as Record<string, Json>;
  str(b.label, `${path}.label`);
  oneOf(b.icon, BUTTON_ICONS, `${path}.icon`);
  oneOf(b.style, BUTTON_STYLES, `${path}.style`);
  obj(b.action, `${path}.action`);
  const a = b.action as Record<string, Json>;
  oneOf(a.kind, BUTTON_ACTIONS, `${path}.action.kind`);
  if (a.kind === 'page') str(a.pageId, `${path}.action.pageId`);
  if (a.kind === 'bookmark') str(a.bookmarkId, `${path}.action.bookmarkId`);
  if (b.tooltip !== undefined) str(b.tooltip, `${path}.tooltip`);
}

/** Bookmark (v4). Rujukan ke halaman/visual yang hilang dilaporkan saat diterapkan, bukan ditolak. */
function bookmarks(v: Json, path: string): void {
  arr(v, path);
  (v as Json[]).forEach((b, i) => {
    const p = `${path}[${i}]`;
    obj(b, p);
    const bb = b as Record<string, Json>;
    for (const k of ['id', 'name', 'pageId']) str(bb[k], `${p}.${k}`);
    obj(bb.slicers, `${p}.slicers`);
    for (const [id, s] of Object.entries(bb.slicers as Record<string, Json>)) {
      obj(s, `${p}.slicers.${id}`);
      const ss = s as Record<string, Json>;
      if (ss.selection !== null) obj(ss.selection, `${p}.slicers.${id}.selection`);
      if (ss.field !== null) obj(ss.field, `${p}.slicers.${id}.field`);
    }
    obj(bb.crossFilters, `${p}.crossFilters`);
    for (const [id, cf] of Object.entries(bb.crossFilters as Record<string, Json>)) {
      obj(cf, `${p}.crossFilters.${id}`);
      const c = cf as Record<string, Json>;
      str(c.sourceVisualId, `${p}.crossFilters.${id}.sourceVisualId`);
      arr(c.tuples, `${p}.crossFilters.${id}.tuples`);
      arr(c.filters, `${p}.crossFilters.${id}.filters`);
    }
    obj(bb.drill, `${p}.drill`);
    for (const [id, d] of Object.entries(bb.drill as Record<string, Json>)) {
      obj(d, `${p}.drill.${id}`);
      num((d as Record<string, Json>).level, `${p}.drill.${id}.level`);
      arr((d as Record<string, Json>).path, `${p}.drill.${id}.path`);
    }
    if (bb.filters !== undefined) {
      obj(bb.filters, `${p}.filters`);
      const bf = bb.filters as Record<string, Json>;
      filterCards(bf.report, `${p}.filters.report`, 'report');
      obj(bf.pages, `${p}.filters.pages`);
      for (const [id, cards] of Object.entries(bf.pages as Record<string, Json>)) filterCards(cards, `${p}.filters.pages.${id}`, 'page');
      obj(bf.visuals, `${p}.filters.visuals`);
      for (const [id, cards] of Object.entries(bf.visuals as Record<string, Json>)) filterCards(cards, `${p}.filters.visuals.${id}`, 'visual');
    }
  });
}
const SCALES = ['pink', 'palette', 'diverging', ...CF_COLORS];

const FILTER_KINDS = ['basic', 'advanced', 'range', 'topN', 'relativeDate'];
const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'startsWith', 'notStartsWith', 'blank', 'notBlank'];
const RELATIVE_UNITS = ['day', 'week', 'month', 'quarter', 'year'];
const isScalar = (v: Json) => v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
const scalarOrNull = (v: Json, path: string) => expect(v === undefined || v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)), path, 'expected number, string, or null');
const bool = (v: Json, path: string) => expect(v === undefined || typeof v === 'boolean', path, 'expected boolean');

/** Kartu panel Filter (v6). Kolom yang tidak ada lagi dilaporkan saat dirender, bukan ditolak. */
function filterCards(v: Json, path: string, level: 'report' | 'page' | 'visual'): void {
  arr(v, path);
  const ids = new Set<string>();
  (v as Json[]).forEach((c, i) => {
    const p = `${path}[${i}]`;
    obj(c, p);
    const cc = c as Record<string, Json>;
    str(cc.id, `${p}.id`);
    expect(!ids.has(cc.id as string), `${p}.id`, 'duplicate id');
    ids.add(cc.id as string);
    obj(cc.field, `${p}.field`);
    const field = cc.field as Record<string, Json>;
    str(field.tableId, `${p}.field.tableId`);
    str(field.column, `${p}.field.column`);
    if (field.datePart !== undefined) oneOf(field.datePart, ['year', 'quarter', 'month', 'day'], `${p}.field.datePart`);
    bool(cc.locked, `${p}.locked`);
    bool(cc.hidden, `${p}.hidden`);
    obj(cc.filter, `${p}.filter`);
    const f = cc.filter as Record<string, Json>;
    const fp = `${p}.filter`;
    oneOf(f.kind, FILTER_KINDS, `${fp}.kind`);
    switch (f.kind) {
      case 'basic':
        oneOf(f.mode, ['include', 'exclude'], `${fp}.mode`);
        arr(f.values, `${fp}.values`);
        (f.values as Json[]).forEach((x, j) => expect(isScalar(x), `${fp}.values[${j}]`, 'expected scalar'));
        break;
      case 'advanced':
        oneOf(f.join, ['and', 'or'], `${fp}.join`);
        arr(f.conditions, `${fp}.conditions`);
        (f.conditions as Json[]).forEach((x, j) => {
          obj(x, `${fp}.conditions[${j}]`);
          oneOf((x as Record<string, Json>).op, FILTER_OPS, `${fp}.conditions[${j}].op`);
          scalarOrNull((x as Record<string, Json>).value, `${fp}.conditions[${j}].value`);
        });
        break;
      case 'range':
        scalarOrNull(f.min, `${fp}.min`);
        scalarOrNull(f.max, `${fp}.max`);
        bool(f.minExclusive, `${fp}.minExclusive`);
        bool(f.maxExclusive, `${fp}.maxExclusive`);
        break;
      case 'topN':
        expect(level === 'visual', `${fp}.kind`, 'Top N is only allowed on visual-level filters');
        oneOf(f.direction, ['top', 'bottom'], `${fp}.direction`);
        num(f.n, `${fp}.n`);
        if (f.by !== null) fieldRef(f.by, `${fp}.by`);
        break;
      case 'relativeDate':
        oneOf(f.period, ['last', 'this', 'previous'], `${fp}.period`);
        num(f.n, `${fp}.n`);
        oneOf(f.unit, RELATIVE_UNITS, `${fp}.unit`);
        bool(f.includeToday, `${fp}.includeToday`);
        if (f.anchor !== undefined && f.anchor !== null) expect(typeof f.anchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.anchor), `${fp}.anchor`, 'expected YYYY-MM-DD');
        break;
    }
  });
}

/** Opsi visual Sub-fase 2C-2 (v5). Rujukan GeoJSON yang hilang dilaporkan saat dirender. */
function visualOptions2d1(o: Record<string, Json>, path: string): void {
  if (o.syncGroup !== undefined) str(o.syncGroup, `${path}.syncGroup`);
  if (o.others !== undefined) {
    obj(o.others, `${path}.others`);
    const x = o.others as Record<string, Json>;
    oneOf(x.mode, ['off', 'topN', 'percent'], `${path}.others.mode`);
    if (x.n !== undefined) num(x.n, `${path}.others.n`);
    if (x.percent !== undefined) num(x.percent, `${path}.others.percent`);
  }
}

/** Parameter statistik robust (v9): angka bila diisi; dibatasi ke rentang sah saat dipakai. */
function robustSettings(v: Record<string, Json>, path: string): void {
  if (v.threshold !== undefined) num(v.threshold, `${path}.threshold`);
  if (v.window !== undefined) num(v.window, `${path}.window`);
}

/** Opsi visual Sub-fase 3A (v9): deteksi anomali garis/area dan visual Insight. */
function visualOptions3a(o: Record<string, Json>, path: string): void {
  if (o.anomaly !== undefined) {
    obj(o.anomaly, `${path}.anomaly`);
    const a = o.anomaly as Record<string, Json>;
    expect(typeof a.enabled === 'boolean', `${path}.anomaly.enabled`, 'expected boolean');
    if (a.weekday !== undefined) expect(typeof a.weekday === 'boolean', `${path}.anomaly.weekday`, 'expected boolean');
    robustSettings(a, `${path}.anomaly`);
  }
  if (o.insight !== undefined) {
    obj(o.insight, `${path}.insight`);
    const x = o.insight as Record<string, Json>;
    if (x.grain !== undefined) oneOf(x.grain, ['day', 'month', 'quarter', 'year'], `${path}.insight.grain`);
    robustSettings(x, `${path}.insight`);
  }
}

/** Opsi papan baca (v12): teks, subjudul, garis bertangga, nama di ujung garis, dan penanda hari ini. */
function visualOptions12(o: Record<string, Json>, path: string): void {
  if (o.text !== undefined) {
    obj(o.text, `${path}.text`);
    for (const k of ['heading', 'body']) if ((o.text as Record<string, Json>)[k] !== undefined) str((o.text as Record<string, Json>)[k], `${path}.text.${k}`);
  }
  for (const k of ['subtitle', 'today', 'next', 'say']) if (o[k] !== undefined) str(o[k], `${path}.${k}`);
  if (o.words !== undefined) {
    obj(o.words, `${path}.words`);
    for (const k of ['one', 'many', 'what']) if ((o.words as Record<string, Json>)[k] !== undefined) str((o.words as Record<string, Json>)[k], `${path}.words.${k}`);
  }
  if (o.slots !== undefined) {
    arr(o.slots, `${path}.slots`);
    for (const n of o.slots as Json[]) expect(typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 8, `${path}.slots`, 'expected palette numbers from 0 to 8');
  }
  for (const k of ['step', 'endLabels', 'wrap', 'overlap', 'required', 'near']) if (o[k] !== undefined) expect(typeof o[k] === 'boolean', `${path}.${k}`, 'expected boolean');
}

/** Aturan kualitas, kamus, dan peran (v16). */
function governance(v: Json, tables: Set<string>): void {
  const p = '$.model.govern';
  obj(v, p);
  const g = v as Record<string, Json>;
  arr(g.rules, `${p}.rules`);
  (g.rules as Json[]).forEach((x, i) => {
    const at = `${p}.rules[${i}]`;
    obj(x, at);
    const r = x as Record<string, Json>;
    str(r.id, `${at}.id`);
    expect(typeof r.tableId === 'string' && tables.has(r.tableId), `${at}.tableId`, 'unknown table');
    oneOf(r.kind, RULE_KINDS, `${at}.kind`);
    oneOf(r.level, ['note', 'stop'], `${at}.level`);
    if (r.kind === 'measure') str(r.measureId, `${at}.measureId`);
    else if (r.kind !== 'rows') str(r.column, `${at}.column`);
    for (const k of ['min', 'max', 'days', 'allow']) if (r[k] !== undefined) num(r[k], `${at}.${k}`);
    if (r.pattern !== undefined) str(r.pattern, `${at}.pattern`);
    if (r.values !== undefined) arr(r.values, `${at}.values`);
    if (r.other !== undefined) {
      obj(r.other, `${at}.other`);
      for (const k of ['tableId', 'column']) str((r.other as Record<string, Json>)[k], `${at}.other.${k}`);
    }
  });
  obj(g.entries, `${p}.entries`);
  for (const [k, x] of Object.entries(g.entries as Record<string, Json>)) {
    const at = `${p}.entries.${k}`;
    obj(x, at);
    const e = x as Record<string, Json>;
    for (const f of ['description', 'owner']) if (e[f] !== undefined) str(e[f], `${at}.${f}`);
    if (e.status !== undefined) oneOf(e.status, ['certified', 'checked', 'draft'], `${at}.status`);
    if (e.sensitivity !== undefined) oneOf(e.sensitivity, ['public', 'internal', 'personal'], `${at}.sensitivity`);
  }
  arr(g.roles, `${p}.roles`);
  (g.roles as Json[]).forEach((x, i) => {
    const at = `${p}.roles[${i}]`;
    obj(x, at);
    const r = x as Record<string, Json>;
    for (const k of ['id', 'name']) str(r[k], `${at}.${k}`);
    arr(r.rules, `${at}.rules`);
    (r.rules as Json[]).forEach((y, j) => {
      obj(y, `${at}.rules[${j}]`);
      const q = y as Record<string, Json>;
      for (const k of ['tableId', 'column']) str(q[k], `${at}.rules[${j}].${k}`);
      arr(q.values, `${at}.rules[${j}].values`);
    });
  });
}

/** Opsi visual analisis (v16). */
function visualOptions16(o: Record<string, Json>, path: string): void {
  if (o.level !== undefined) expect(typeof o.level === 'number' && [90, 95, 99].includes(o.level), `${path}.level`, 'expected 90, 95, or 99');
  if (o.compareWith !== undefined) str(o.compareWith, `${path}.compareWith`);
  if (o.clusters !== undefined) expect(typeof o.clusters === 'number' && Number.isInteger(o.clusters) && o.clusters >= 2 && o.clusters <= 12, `${path}.clusters`, 'expected a whole number from 2 to 12');
  if (o.goal !== undefined) num(o.goal, `${path}.goal`);
  if (o.shape !== undefined) oneOf(o.shape, ['line', 'column'], `${path}.shape`);
  for (const k of ['ownScale', 'trend']) if (o[k] !== undefined) expect(typeof o[k] === 'boolean', `${path}.${k}`, 'expected boolean');
  if (o.follow !== undefined) oneOf(o.follow, ['mark'], `${path}.follow`);
  if (o.ignores !== undefined) {
    arr(o.ignores, `${path}.ignores`);
    for (const id of o.ignores as Json[]) str(id, `${path}.ignores`);
  }
  if (o.guides !== undefined) {
    arr(o.guides, `${path}.guides`);
    (o.guides as Json[]).forEach((g, i) => {
      obj(g, `${path}.guides[${i}]`);
      const x = g as Record<string, Json>;
      oneOf(x.kind, ['average', 'median', 'fixed'], `${path}.guides[${i}].kind`);
      if (x.value !== undefined) num(x.value, `${path}.guides[${i}].value`);
      if (x.label !== undefined) str(x.label, `${path}.guides[${i}].label`);
    });
  }
  if (o.breakdown !== undefined) {
    arr(o.breakdown, `${path}.breakdown`);
    (o.breakdown as Json[]).forEach((s, i) => {
      obj(s, `${path}.breakdown[${i}]`);
      const x = s as Record<string, Json>;
      expect(x.by === 'max' || x.by === 'min' || (typeof x.by === 'number' && Number.isInteger(x.by) && x.by >= 0), `${path}.breakdown[${i}].by`, 'expected a factor number, "max", or "min"');
      if (x.value !== undefined) expect(x.value === null || ['string', 'number', 'boolean'].includes(typeof x.value), `${path}.breakdown[${i}].value`, 'expected a single value');
    });
  }
}

/** Opsi yang menunjuk ke jawabannya (v18). */
function visualOptions18(o: Record<string, Json>, path: string): void {
  if (o.highlight !== undefined) {
    arr(o.highlight, `${path}.highlight`);
    (o.highlight as Json[]).forEach((x, i) => expect(typeof x === 'string' || typeof x === 'number', `${path}.highlight[${i}]`, 'expected a name'));
  }
  if (o.compare !== undefined) oneOf(o.compare, ['target', 'against', 'growth'], `${path}.compare`);
  if (o.good !== undefined) oneOf(o.good, ['up', 'down'], `${path}.good`);
  if (o.compareLabel !== undefined) str(o.compareLabel, `${path}.compareLabel`);
  for (const k of ['band', 'diagonal']) if (o[k] !== undefined) expect(typeof o[k] === 'boolean', `${path}.${k}`, 'expected boolean');
  if (o.tableSort !== undefined) {
    obj(o.tableSort, `${path}.tableSort`);
    const s = o.tableSort as Record<string, Json>;
    oneOf(s.kind, ['key', 'measure'], `${path}.tableSort.kind`);
    expect(Number.isInteger(s.index) && (s.index as number) >= 0, `${path}.tableSort.index`, 'expected a whole number');
    oneOf(s.dir, ['asc', 'desc'], `${path}.tableSort.dir`);
  }
}

/** Opsi visual Sub-fase 3D (v10): peramalan garis/area. */
function visualOptions3d(o: Record<string, Json>, path: string): void {
  if (o.forecast === undefined) return;
  obj(o.forecast, `${path}.forecast`);
  const f = o.forecast as Record<string, Json>;
  expect(typeof f.enabled === 'boolean', `${path}.forecast.enabled`, 'expected boolean');
  for (const k of ['horizon', 'season', 'ignoreLast']) if (f[k] !== undefined) num(f[k], `${path}.forecast.${k}`);
  if (f.model !== undefined) oneOf(f.model, ['auto', ...FORECAST_FAMILIES], `${path}.forecast.model`);
  if (f.scale !== undefined) oneOf(f.scale, ['auto', 'linear', 'log'], `${path}.forecast.scale`);
  const levels: number[] = [0, ...INTERVAL_LEVELS];
  if (f.level !== undefined) expect(typeof f.level === 'number' && levels.includes(f.level), `${path}.forecast.level`, `expected one of ${levels.join('|')}`);
}

function visualOptions2c2(o: Record<string, Json>, path: string): void {
  for (const k of ['showTotal', 'subtotals']) if (o[k] !== undefined) expect(typeof o[k] === 'boolean', `${path}.${k}`, 'expected boolean');
  if (o.funnelPercent !== undefined) oneOf(o.funnelPercent, ['first', 'previous'], `${path}.funnelPercent`);
  for (const k of ['gaugeMin', 'gaugeMax']) if (o[k] !== undefined) num(o[k], `${path}.${k}`);
  if (o.colorScale !== undefined) oneOf(o.colorScale, SCALES, `${path}.colorScale`);
  if (o.map !== undefined) {
    obj(o.map, `${path}.map`);
    const m = o.map as Record<string, Json>;
    str(m.geoId, `${path}.map.geoId`);
    if (m.focus !== undefined) expect(typeof m.focus === 'boolean', `${path}.map.focus`, 'expected boolean');
    if (m.property !== undefined) str(m.property, `${path}.map.property`);
  }
}

/** Aset GeoJSON (v5): metadata wajib, isi opsional tetapi harus GeoJSON poligon yang sah. */
function geoAssets(v: Json, path: string): void {
  arr(v, path);
  const ids = new Set<string>();
  (v as Json[]).forEach((g, i) => {
    const p = `${path}[${i}]`;
    obj(g, p);
    const gg = g as Record<string, Json>;
    for (const k of ['id', 'name', 'fileName']) str(gg[k], `${p}.${k}`);
    num(gg.bytes, `${p}.bytes`);
    num(gg.featureCount, `${p}.featureCount`);
    arr(gg.properties, `${p}.properties`);
    (gg.properties as Json[]).forEach((x, j) => str(x, `${p}.properties[${j}]`));
    if (gg.data !== undefined) expect(isGeoCollection(gg.data), `${p}.data`, 'expected GeoJSON FeatureCollection of polygons');
    expect(!ids.has(gg.id as string), `${p}.id`, 'duplicate id');
    ids.add(gg.id as string);
  });
}

const DATA_TYPES = ['integer', 'decimal', 'text', 'boolean', 'date', 'datetime', 'time', 'other'];

/** Validasi struktural; pesan galat menunjuk jalur properti yang bermasalah. */
export function validateReport(raw: Json): ReportFile {
  obj(raw, '$');
  const r = raw as Record<string, Json>;
  expect(r.format === REPORT_FORMAT, '$.format', `expected "${REPORT_FORMAT}"`);
  num(r.version, '$.version');
  if ((r.version as number) > REPORT_VERSION) throw new ReportFormatError('newer', r.version as number);
  obj(r.model, '$.model');
  const model = r.model as Record<string, Json>;
  arr(model.tables, '$.model.tables');
  arr(model.relationships, '$.model.relationships');
  arr(model.measures, '$.model.measures');
  const tableIds = new Set<string>();
  const physical = new Set<string>();
  const checkColumns = (list: Json, p: string) => {
    arr(list, p);
    (list as Json[]).forEach((c, j) => {
      obj(c, `${p}[${j}]`);
      const cc = c as Record<string, Json>;
      str(cc.name, `${p}[${j}].name`);
      str(cc.sqlType, `${p}[${j}].sqlType`);
      expect(DATA_TYPES.includes(cc.dataType as string), `${p}[${j}].dataType`, 'unknown data type');
    });
  };
  const physicalName = (v: Json, p: string) => {
    str(v, p);
    expect(SQL_NAME.test(v as string), p, 'invalid identifier');
    expect(!physical.has((v as string).toLowerCase()), p, 'duplicate physical table name');
    physical.add((v as string).toLowerCase());
  };
  (model.tables as Json[]).forEach((t, i) => {
    const p = `$.model.tables[${i}]`;
    obj(t, p);
    const tt = t as Record<string, Json>;
    str(tt.id, `${p}.id`);
    str(tt.name, `${p}.name`);
    physicalName(tt.sqlName, `${p}.sqlName`);
    if (tt.rawSqlName !== undefined) physicalName(tt.rawSqlName, `${p}.rawSqlName`);
    num(tt.rowCount, `${p}.rowCount`);
    obj(tt.source, `${p}.source`);
    const source = tt.source as Record<string, Json>;
    str(source.fileName, `${p}.source.fileName`);
    expect(['csv', 'excel', 'parquet', 'json', 'derived', 'calendar', 'database'].includes(source.format as string), `${p}.source.format`, 'unknown format');
    if (source.format === 'database') {
      obj(source.database, `${p}.source.database`);
      const db = source.database as Record<string, Json>;
      str(db.connection, `${p}.source.database.connection`);
      if (db.sql !== undefined) str(db.sql, `${p}.source.database.sql`);
      else {
        obj(db.table, `${p}.source.database.table`);
        str((db.table as Record<string, Json>).name, `${p}.source.database.table.name`);
      }
      if (db.limit !== undefined) num(db.limit, `${p}.source.database.limit`);
      if (db.recent !== undefined) {
        obj(db.recent, `${p}.source.database.recent`);
        const recent = db.recent as Record<string, Json>;
        str(recent.column, `${p}.source.database.recent.column`);
        expect(Number.isInteger(recent.days) && (recent.days as number) > 0, `${p}.source.database.recent.days`, 'a whole number above 0 is needed');
      }
    }
    if (source.format === 'derived') str(source.baseTableId, `${p}.source.baseTableId`);
    if (source.format === 'calendar') {
      obj(source.calendar, `${p}.source.calendar`);
      const cal = source.calendar as Record<string, Json>;
      str(cal.tableId, `${p}.source.calendar.tableId`);
      str(cal.column, `${p}.source.calendar.column`);
      expect(typeof cal.fullYears === 'boolean', `${p}.source.calendar.fullYears`, 'expected boolean');
      expect(cal.locale === 'id' || cal.locale === 'en', `${p}.source.calendar.locale`, 'expected "id" or "en"');
    }
    if (tt.dateTable !== undefined) {
      obj(tt.dateTable, `${p}.dateTable`);
      str((tt.dateTable as Record<string, Json>).column, `${p}.dateTable.column`);
    }
    checkColumns(tt.columns, `${p}.columns`);
    if (tt.hidden !== undefined) expect(typeof tt.hidden === 'boolean', `${p}.hidden`, 'expected boolean');
    if (tt.hiddenColumns !== undefined) {
      arr(tt.hiddenColumns, `${p}.hiddenColumns`);
      (tt.hiddenColumns as Json[]).forEach((x, j) => str(x, `${p}.hiddenColumns[${j}]`));
    }
    if (tt.sortBy !== undefined) {
      obj(tt.sortBy, `${p}.sortBy`);
      for (const [k, v] of Object.entries(tt.sortBy as Record<string, Json>)) str(v, `${p}.sortBy.${k}`);
    }
    if (tt.labels !== undefined) {
      obj(tt.labels, `${p}.labels`);
      for (const [k, v] of Object.entries(tt.labels as Record<string, Json>)) str(v, `${p}.labels.${k}`);
    }
    if (tt.rawColumns !== undefined) checkColumns(tt.rawColumns, `${p}.rawColumns`);
    if (tt.steps !== undefined) {
      arr(tt.steps, `${p}.steps`);
      (tt.steps as Json[]).forEach((s, j) => {
        const sp = `${p}.steps[${j}]`;
        obj(s, sp);
        const ss = s as Record<string, Json>;
        str(ss.id, `${sp}.id`);
        expect(typeof ss.enabled === 'boolean', `${sp}.enabled`, 'expected boolean');
        expect(STEP_KINDS.includes(ss.kind as never), `${sp}.kind`, 'unknown step kind');
      });
      // Parameter langkah divalidasi saat pipeline dijalankan; langkah yang salah ditandai, bukan menggagalkan pembukaan.
    }
    expect(!tableIds.has(tt.id as string), `${p}.id`, 'duplicate id');
    tableIds.add(tt.id as string);
  });
  (model.relationships as Json[]).forEach((rel, i) => {
    const p = `$.model.relationships[${i}]`;
    obj(rel, p);
    const rr = rel as Record<string, Json>;
    for (const k of ['id', 'fromTableId', 'fromColumn', 'toTableId', 'toColumn']) str(rr[k], `${p}.${k}`);
    expect(tableIds.has(rr.fromTableId as string) && tableIds.has(rr.toTableId as string), p, 'unknown table');
    expect(typeof rr.active === 'boolean', `${p}.active`, 'expected boolean');
  });
  (model.measures as Json[]).forEach((m, i) => {
    const p = `$.model.measures[${i}]`;
    obj(m, p);
    const mm = m as Record<string, Json>;
    for (const k of ['id', 'name', 'tableId', 'expression']) str(mm[k], `${p}.${k}`);
    obj(mm.format, `${p}.format`);
    if ((mm.format as Record<string, Json>).blank !== undefined) str((mm.format as Record<string, Json>).blank, `${p}.format.blank`);
    if (mm.hidden !== undefined) expect(typeof mm.hidden === 'boolean', `${p}.hidden`, 'expected boolean');
    if (mm.smallest !== undefined) {
      obj(mm.smallest, `${p}.smallest`);
      const rule = mm.smallest as Record<string, Json>;
      str(rule.of, `${p}.smallest.of`);
      expect(typeof rule.min === 'number' && rule.min >= 2, `${p}.smallest.min`, 'expected a number of 2 or more');
    }
    if (mm.parameter !== undefined) {
      obj(mm.parameter, `${p}.parameter`);
      const q = mm.parameter as Record<string, Json>;
      for (const k of ['min', 'max', 'step']) num(q[k], `${p}.parameter.${k}`);
      expect((q.min as number) < (q.max as number) && (q.step as number) > 0, `${p}.parameter`, 'expected min below max and a positive step');
      expect(Number.isFinite(Number(mm.expression)), `${p}.expression`, 'a slider holds one number');
    }
  });
  if (model.govern !== undefined) governance(model.govern, tableIds);
  obj(r.report, '$.report');
  const report = r.report as Record<string, Json>;
  arr(report.pages, '$.report.pages');
  (report.pages as Json[]).forEach((pg, i) => {
    const p = `$.report.pages[${i}]`;
    obj(pg, p);
    const pp = pg as Record<string, Json>;
    str(pp.id, `${p}.id`);
    str(pp.name, `${p}.name`);
    arr(pp.visuals, `${p}.visuals`);
    if (pp.filters !== undefined) filterCards(pp.filters, `${p}.filters`, 'page');
    (pp.visuals as Json[]).forEach((v, j) => {
      const vp = `${p}.visuals[${j}]`;
      obj(v, vp);
      const vv = v as Record<string, Json>;
      str(vv.id, `${vp}.id`);
      expect(typeof vv.type === 'string' && (vv.type as string) in VISUALS, `${vp}.type`, 'unknown visual type');
      obj(vv.layout, `${vp}.layout`);
      for (const k of ['x', 'y', 'w', 'h']) num((vv.layout as Record<string, Json>)[k], `${vp}.layout.${k}`);
      obj(vv.fields, `${vp}.fields`);
      if (vv.options === undefined) vv.options = {};
      obj(vv.options, `${vp}.options`);
      const options = vv.options as Record<string, Json>;
      if (options.button !== undefined) buttonOptions(options.button, `${vp}.options.button`);
      visualOptions2c2(options, `${vp}.options`);
      visualOptions2d1(options, `${vp}.options`);
      visualOptions3a(options, `${vp}.options`);
      visualOptions3d(options, `${vp}.options`);
      visualOptions12(options, `${vp}.options`);
      visualOptions16(options, `${vp}.options`);
      visualOptions18(options, `${vp}.options`);
      if (vv.filters !== undefined) filterCards(vv.filters, `${vp}.filters`, 'visual');
      if (vv.conditionalFormats !== undefined) conditionalFormats(vv.conditionalFormats, `${vp}.conditionalFormats`);
      (vv as { type: VisualType }).type = vv.type as VisualType;
    });
  });
  obj(report.theme, '$.report.theme');
  if (report.bookmarks !== undefined) bookmarks(report.bookmarks, '$.report.bookmarks');
  if (report.geo !== undefined) geoAssets(report.geo, '$.report.geo');
  if (report.glossary !== undefined) {
    obj(report.glossary, '$.report.glossary');
    for (const [k, v] of Object.entries(report.glossary as Record<string, Json>)) str(v, `$.report.glossary.${k}`);
  }
  if (report.filters !== undefined) filterCards(report.filters, '$.report.filters', 'report');
  if (r.data !== undefined) {
    obj(r.data, '$.data');
    for (const [id, d] of Object.entries(r.data as Record<string, Json>)) {
      obj(d, `$.data.${id}`);
      const dd = d as Record<string, Json>;
      expect(dd.encoding === 'arrow-ipc-stream+gzip+base64', `$.data.${id}.encoding`, 'unknown encoding');
      str(dd.payload, `$.data.${id}.payload`);
    }
  }
  return raw as unknown as ReportFile;
}

export function parseReportText(text: string): ReportFile {
  let raw: Json;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ReportFormatError(`JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return validateReport(migrateReport(raw));
}

// -----------------------------------------------------------------------------
// Kompresi data tertanam

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export { bytesToBase64 };

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Base64 bertahap (T29): dikodekan per potongan kelipatan 3 byte (sehingga hasil tiap potongan dapat
 * disambung) dan memberi kesempatan thread utama menggambar ulang di antara potongan.
 */
export async function bytesToBase64Async(bytes: Uint8Array, chunkBytes = 3 * 256 * 1024): Promise<string> {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkBytes) {
    parts.push(bytesToBase64(bytes.subarray(i, i + chunkBytes)));
    if (i + chunkBytes < bytes.length) await new Promise((r) => setTimeout(r, 0));
  }
  return parts.join('');
}

/**
 * Gzip bertahap (T29): data diberikan ke CompressionStream per potongan 1 MB dan setiap potongan
 * ditunggu, sehingga kompresi ratusan MB tidak menjadi satu tugas panjang di thread utama.
 */
export async function gzipChunked(parts: readonly Uint8Array[], chunk = 1 << 20): Promise<Uint8Array> {
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const out = new Response(cs.readable).arrayBuffer();
  for (const part of parts) {
    for (let i = 0; i < part.length; i += chunk) await writer.write(part.subarray(i, i + chunk) as Uint8Array<ArrayBuffer>);
  }
  await writer.close();
  return new Uint8Array(await out);
}

export async function encodeTableData(ipc: Uint8Array | readonly Uint8Array[], rows: number): Promise<EmbeddedTable> {
  const gz = await gzipChunked(ipc instanceof Uint8Array ? [ipc] : ipc);
  return { encoding: 'arrow-ipc-stream+gzip+base64', rows, payload: await bytesToBase64Async(gz) };
}

/**
 * Isi berkas laporan sebagai Blob. Data tertanam (base64, tanpa karakter yang perlu di-escape JSON)
 * disisipkan sebagai bagian Blob tersendiri, sehingga `JSON.stringify` hanya memproses bagian kecil
 * laporan dan tidak menyalin ratusan MB teks di thread utama (T29). Hasilnya JSON yang sama dengan
 * `JSON.stringify(file)`.
 */
export function reportFileBlob(file: ReportFile): Blob {
  const { data, ...rest } = file;
  const head = JSON.stringify(rest);
  if (!data || !Object.keys(data).length) return new Blob([JSON.stringify(file)], { type: 'application/json' });
  const parts: BlobPart[] = [head.slice(0, -1), ',"data":{'];
  Object.entries(data).forEach(([id, d], i) => {
    if (!/^[A-Za-z0-9+/=]*$/.test(d.payload)) throw new Error('payload bukan base64');
    parts.push(`${i ? ',' : ''}${JSON.stringify(id)}:{"encoding":${JSON.stringify(d.encoding)},"rows":${JSON.stringify(d.rows)},"payload":"`, d.payload, '"}');
  });
  parts.push('}}');
  return new Blob(parts, { type: 'application/json' });
}

export async function decodeTableData(data: EmbeddedTable): Promise<Uint8Array> {
  return pipe(base64ToBytes(data.payload), new DecompressionStream('gzip'));
}

export function safeFileName(name: string): string {
  const base = name.replace(/\.nusabi\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'laporan';
  return `${base}${REPORT_EXTENSION}`;
}
