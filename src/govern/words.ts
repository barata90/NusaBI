import type { TFunction } from '../i18n';
import type { ModelSnapshot } from '../model/types';
import { formatDate, formatNumber } from '../visuals/format';
import type { RuleResult } from './quality';
import type { QualityRule } from './types';

/** Aturan dan hasilnya dalam kalimat biasa. */
export function ruleText(r: QualityRule, model: ModelSnapshot, t: TFunction, locale: string): string {
  const format = r.kind === 'measure' ? model.measures.find((m) => m.id === r.measureId)?.format : undefined;
  const n = (v: number) => formatNumber(v, locale, format);
  const base = (() => {
    switch (r.kind) {
      case 'oneOf': {
        const v = (r.values ?? []).map(String);
        return t('q.say.oneOf', { values: v.length > 8 ? `${v.slice(0, 8).join(', ')}, …` : v.join(', ') });
      }
      case 'range':
      case 'measure':
        return r.min !== undefined && r.max !== undefined ? t('q.say.between', { min: n(r.min), max: n(r.max) }) : r.max !== undefined ? t('q.say.max', { max: n(r.max) }) : t('q.say.min', { min: n(r.min ?? 0) });
      case 'pattern':
        return t('q.say.pattern', { pattern: r.pattern ?? '' });
      case 'inTable':
        return t('q.say.inTable', { table: model.tables.find((x) => x.id === r.other?.tableId)?.name ?? '?', column: r.other?.column ?? '?' });
      case 'rows':
        return t('q.say.rows', { n: n(r.min ?? 1) });
      case 'fresh':
        return t('q.say.fresh', { n: n(r.days ?? 30) });
      default:
        return t(`q.kind.${r.kind}`);
    }
  })();
  return r.allow ? `${base} (${t('q.say.allow', { share: formatNumber(r.allow, locale, { kind: 'percent', decimals: 1 }) })})` : base;
}

export function foundText(r: QualityRule, x: RuleResult, model: ModelSnapshot, t: TFunction, locale: string): string {
  const n = (v: number) => formatNumber(v, locale);
  if (r.kind === 'measure') return t('q.found.now', { v: x.found === null ? '-' : formatNumber(Number(x.found), locale, model.measures.find((m) => m.id === r.measureId)?.format) });
  if (r.kind === 'rows') return t('q.found.rows', { n: n(x.rows) });
  if (r.kind === 'fresh') return t('q.found.date', { date: x.found ? formatDate(x.found, locale) : '-' });
  if (x.bad === 0) return t('q.found.none', { n: n(x.rows) });
  return t('q.found.some', { bad: n(x.bad), n: n(x.rows), share: x.share < 0.001 ? '< 0.1%' : formatNumber(x.share, locale, { kind: 'percent', decimals: 1 }) });
}

export const ruleWhere = (r: QualityRule, model: ModelSnapshot) =>
  r.kind === 'measure' ? (model.measures.find((m) => m.id === r.measureId)?.name ?? '?') : `${model.tables.find((x) => x.id === r.tableId)?.name ?? '?'}${r.column ? `[${r.column}]` : ''}`;

export type RuleState = 'ok' | 'note' | 'stop' | 'gone';
export const stateOf = (r: QualityRule, x: RuleResult | 'gone'): RuleState => (x === 'gone' ? 'gone' : x.ok ? 'ok' : r.level);

/** Satu kalimat untuk seluruh pemeriksaan: apakah angkanya dapat dipakai. */
export function summaryText(rules: QualityRule[], results: Map<string, RuleResult | 'gone'>, model: ModelSnapshot, t: TFunction): { level: RuleState | 'none'; text: string } {
  if (!rules.length) return { level: 'none', text: t('q.sum.none') };
  const known = rules.filter((r) => results.has(r.id));
  // Belum satu pun selesai diperiksa: jangan sampai terbaca "semua 0 aturan dipenuhi".
  if (!known.length) return { level: 'none', text: t('common.loading') };
  const states = known.map((r) => ({ r, s: stateOf(r, results.get(r.id)!) }));
  const ok = states.filter((x) => x.s === 'ok').length;
  const stop = states.filter((x) => x.s === 'stop');
  const note = states.filter((x) => x.s === 'note' || x.s === 'gone');
  const names = (list: typeof states) => [...new Set(list.map((x) => ruleWhere(x.r, model)))].slice(0, 4).join(', ');
  if (stop.length) return { level: 'stop', text: t('q.sum.stop', { ok, n: known.length, what: names(stop) }) };
  if (note.length) return { level: 'note', text: t('q.sum.note', { ok, n: known.length, what: names(note) }) };
  return { level: 'ok', text: t('q.sum.fine', { n: known.length }) };
}
