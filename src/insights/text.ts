import type { TFunction } from '../i18n';
import type { Scalar } from '../model/filters';
import { formatNumber, monthName } from '../visuals/format';
import type { InsightCard, InsightNote } from './cards';
import type { InsightQueryInfo, InsightTime } from './queries';
import type { RobustOptions, RobustSummary } from './stats';

/**
 * Teks kartu dan catatan visual Insight. Murni (tanpa React) agar kalimat dan angkanya dapat diuji:
 * setiap kartu menyebut angka, metode, dan ambang yang dipakai sehingga dapat diverifikasi pembaca.
 */

export interface InsightTextEnv {
  t: TFunction;
  locale: string;
  /** Nilai measure berformat. */
  value(v: number | null): string;
  /** Measure-nya sendiri persen: perubahannya ditulis dalam poin. */
  points?: boolean;
  /** Label periode dari kunci deret. */
  period(keys: Scalar[]): string;
  /** Nama dimensi ke-i. */
  dimName(i: number): string;
  /** Label nilai dimensi ke-i. */
  dimValue(i: number, v: Scalar): string;
}

export type CardTone = 'up' | 'down' | 'high' | 'low' | 'neutral';

export interface CardText {
  title: string;
  lines: string[];
  method: string;
  tone: CardTone;
}

const MINUS = '−';

export function signed(env: InsightTextEnv, v: number): string {
  return `${v > 0 ? '+' : v < 0 ? MINUS : ''}${env.value(Math.abs(v))}`;
}

export function percent(env: InsightTextEnv, v: number): string {
  return formatNumber(v, env.locale, { kind: 'percent', decimals: 1 });
}

/** Skor-z bertanda dengan dua desimal. */
export function zText(env: InsightTextEnv, z: number): string {
  const abs = formatNumber(Math.abs(z), env.locale, { kind: 'number', decimals: 2 });
  return z > 0 ? `+${abs}` : z < 0 ? `${MINUS}${abs}` : abs;
}

export function plainNumber(env: InsightTextEnv, v: number): string {
  return formatNumber(v, env.locale, { kind: 'number', decimals: 0 }).replace(/^-/, MINUS);
}

function thresholdText(env: InsightTextEnv, k: number): string {
  return formatNumber(k, env.locale);
}

function scaleText(env: InsightTextEnv, s: RobustSummary): string {
  return env.t('insight.scale', { scale: env.value(s.scale), how: env.t(`insight.scale.${s.kind}`) });
}

/** Label periode: "Des 2024", "K4 2024", "2024", atau label nilai kolom (hari / kolom bukan tanggal). */
export function periodLabel(keys: Scalar[], time: InsightTime, locale: string, t: TFunction, keyText: (v: Scalar) => string): string {
  const [a, b] = keys;
  if (time.grain === 'month' && typeof a === 'number' && typeof b === 'number') return `${monthName(b, locale, 'short')} ${a}`;
  if (time.grain === 'quarter' && typeof a === 'number' && typeof b === 'number') return t('insight.quarterLabel', { q: b, year: a });
  if (time.grain === 'year' && typeof a === 'number') return String(a);
  return keyText(a ?? null);
}

/** "naik 12,5% (+Rp 1.000)" atau "turun Rp 1.000" bila nilai pembanding nol. */
export function changeText(env: InsightTextEnv, from: number, to: number): string {
  const delta = to - from;
  if (delta === 0) return env.t('insight.change.flat');
  const dir = delta > 0 ? 'up' : 'down';
  if (env.points) return env.t(`insight.change.${dir}Points`, { delta: formatNumber(Math.abs(delta) * 100, env.locale, { kind: 'number', decimals: Math.abs(delta) < 0.1 ? 1 : 0 }) });
  const delta_ = signed(env, delta);
  if (from === 0) return env.t(`insight.change.${dir}Abs`, { delta: delta_ });
  return env.t(`insight.change.${dir}`, { pct: percent(env, Math.abs(delta / from)), delta: delta_ });
}

function robustParams(env: InsightTextEnv, options: RobustOptions) {
  return { k: thresholdText(env, options.threshold), w: options.window };
}

export function cardText(card: InsightCard, info: InsightQueryInfo, view: { seriesN: number; residual: RobustSummary | null; change: RobustSummary | null }, env: InsightTextEnv): CardText {
  const t = env.t;
  const { k, w } = robustParams(env, info.options);
  switch (card.kind) {
    case 'latest': {
      const lines: string[] = [];
      if (card.from) {
        lines.push(t('insight.latest.compare', { period: env.period(card.from.keys), value: env.value(card.from.value), change: changeText(env, card.from.value, card.to.value) }));
        if (card.to.gap && card.to.gap > 0) lines.push(t('insight.latest.gap', { n: card.to.gap }));
      } else {
        lines.push(t('insight.latest.only'));
      }
      if (card.lastYear) {
        lines.push(t('insight.latest.compare', { period: env.period(card.lastYear.keys), value: env.value(card.lastYear.value), change: changeText(env, card.lastYear.value, card.to.value) }));
      }
      const delta = card.from ? card.to.value - card.from.value : 0;
      return {
        title: t('insight.latest.title', { period: env.period(card.to.keys), value: env.value(card.to.value) }),
        lines,
        method: t('insight.latest.method'),
        tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'neutral',
      };
    }
    case 'drivers': {
      const { pair } = card;
      const from = env.period(pair.from.keys);
      const to = env.period(pair.to.keys);
      const lines = [t('insight.drivers.total', { change: changeText(env, pair.from.value, pair.to.value), fromValue: env.value(pair.from.value), toValue: env.value(pair.to.value) })];
      for (const d of card.dims) {
        if (!d.rows.length) lines.push(t('insight.drivers.none', { dim: env.dimName(d.dim) }));
        else {
          const items = d.rows.map((r) => t('insight.drivers.item', { value: env.dimValue(d.dim, r.key), delta: signed(env, r.delta), share: percent(env, r.share) }));
          lines.push(t('insight.drivers.dim', { dim: env.dimName(d.dim), items: items.join('; ') }));
        }
        if (!d.additive) lines.push(t('insight.drivers.nonAdditive', { dim: env.dimName(d.dim), sum: signed(env, d.sumDelta), total: signed(env, card.total) }));
      }
      if (card.pending) lines.push(t('insight.drivers.pending'));
      else if (!card.dims.length) lines.push(t('insight.drivers.noDims'));
      return {
        title: t('insight.drivers.title', { from, to }),
        lines,
        method: t('insight.drivers.method', { from, to }),
        tone: card.total > 0 ? 'up' : 'down',
      };
    }
    case 'anomaly': {
      const p = card.point;
      const high = p.anomaly === 1;
      const residual = view.residual;
      return {
        title: t(high ? 'insight.anomaly.titleHigh' : 'insight.anomaly.titleLow', { period: env.period(p.keys) }),
        lines: [t('insight.anomaly.body', { value: env.value(p.value), expected: env.value(p.expected), lower: env.value(p.lower), upper: env.value(p.upper) })],
        method: t('insight.anomaly.method', { z: zText(env, p.z), k, w, n: view.seriesN, scale: residual ? scaleText(env, residual) : '' }),
        tone: high ? 'high' : 'low',
      };
    }
    case 'change': {
      const p = card.point;
      const up = p.bigChange === 1;
      const change = view.change;
      const lines = [t('insight.bigChange.body', { fromValue: env.value(card.from.value), toValue: env.value(p.value), change: changeText(env, card.from.value, p.value) })];
      if (p.gap && p.gap > 0) lines.push(t('insight.latest.gap', { n: p.gap }));
      return {
        title: t(up ? 'insight.bigChange.titleUp' : 'insight.bigChange.titleDown', { from: env.period(card.from.keys), to: env.period(p.keys) }),
        lines,
        method: t('insight.bigChange.method', {
          z: zText(env, p.zDelta ?? 0),
          k,
          n: change?.n ?? 0,
          center: change?.center !== null && change?.center !== undefined ? signed(env, change.center) : '',
          scale: change ? scaleText(env, change) : '',
        }),
        tone: up ? 'up' : 'down',
      };
    }
    case 'outlier': {
      const s = card.stats.summary;
      const median = s.center ?? 0;
      return {
        title: t('insight.outlier.title', { dim: env.dimName(card.dim) }),
        lines: [
          ...card.values.map((v) =>
            t(v.outlier === 1 ? 'insight.outlier.rowHigh' : 'insight.outlier.rowLow', { value: env.dimValue(card.dim, v.keys[0] ?? null), amount: env.value(v.value), median: env.value(median), z: zText(env, v.z) }),
          ),
          ...(card.count > card.values.length ? [t('insight.outlier.more', { count: card.count - card.values.length })] : []),
        ],
        method: t('insight.outlier.method', { dim: env.dimName(card.dim), n: s.n, k, scale: scaleText(env, s) }),
        tone: card.values[0]?.outlier === -1 ? 'low' : 'high',
      };
    }
    case 'quiet':
      return {
        title: t('insight.quiet.title'),
        lines: [t('insight.quiet.body', { n: card.n })],
        method: t('insight.quiet.method', { k, w }),
        tone: 'neutral',
      };
  }
}

export function noteText(note: InsightNote, env: InsightTextEnv): string {
  const t = env.t;
  switch (note.kind) {
    case 'noTime':
      return t('insight.note.noTime');
    case 'noDims':
      return t('insight.note.noDims');
    case 'shortSeries':
      return t('insight.note.shortSeries', { n: note.n, min: note.min });
    case 'blankPeriods':
      return note.value !== null ? t('insight.note.blankPeriodValue', { value: env.value(note.value) }) : t('insight.note.blankPeriods', { rows: note.rows });
    case 'gaps':
      return t('insight.note.gaps', { periods: note.periods });
    case 'seriesTooLong':
      return t('insight.note.seriesTooLong', { limit: plainNumber(env, note.limit) });
    case 'moreAnomalies':
      return t('insight.note.moreAnomalies', { count: note.count });
    case 'moreChanges':
      return t('insight.note.moreChanges', { count: note.count });
    case 'fewCategories':
      return t('insight.note.fewCategories', { dim: env.dimName(note.dim), n: note.n, min: note.min });
    case 'tooManyCategories':
      return t('insight.note.tooManyCategories', { dim: env.dimName(note.dim), limit: plainNumber(env, note.limit) });
    case 'contribTooMany':
      return t('insight.note.contribTooMany', { dim: env.dimName(note.dim), limit: plainNumber(env, note.limit) });
    case 'noChange':
      return t('insight.note.noChange', { from: env.period(note.pair.from.keys), to: env.period(note.pair.to.keys) });
  }
}
