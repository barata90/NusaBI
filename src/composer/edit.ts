import type { Page, VisualConfig, VisualType } from '../report/types';
import type { Catalog } from './catalog';
import { operatorsIn, readPrompt, type Reading } from './read';
import { baseForm, splitWords, type Lang, type Word } from './words';

/**
 * Perintah lanjutan terhadap halaman yang terbuka: mengubah bentuk, membuang, mengganti nama, menyaring, mengganti tema. Yang
 * tidak cocok dengan salah satunya dibaca sebagai grafik tambahan atau dashboard baru.
 */

export type Edit =
  | { kind: 'theme'; dark?: boolean; palette?: Reading['palette'] }
  | { kind: 'remove'; visualIds: string[] }
  | { kind: 'shape'; visualId: string; type: VisualType }
  | { kind: 'top'; visualId: string; n: number; dir?: 'top' | 'bottom' }
  | { kind: 'rename'; visualId?: string; title: string }
  | { kind: 'filter'; reading: Reading }
  | { kind: 'clear' }
  | { kind: 'undo' }
  | { kind: 'add'; prompt: string }
  | { kind: 'new'; prompt: string }
  /** Yang dimaksud lebih dari satu, atau tidak ada di halaman. */
  | { kind: 'which'; verb: 'remove' | 'shape' | 'top' | 'rename'; candidates: string[] };

const verb = (words: string) => words.split(',').map((w) => w.trim().split(' ').map(baseForm));
const REMOVE = verb('remove, delete, drop, get rid of, take out, take away, hapus, hilangkan, buang, hapuskan, tidak perlu');
const SHAPE = verb('change, turn, convert, make, switch, replace, swap, ubah, ganti, jadikan, konversi, tukar, buat, tampilkan, show');
const RENAME = verb('rename, retitle, call, ganti nama, ganti judul, ubah judul, beri judul, namai, change the title, title');
const ADD = verb('add, include, also show, also add, append, put in, tambah, tambahkan, sertakan, masukkan, sekalian tampilkan, tampilkan juga');
const NEW = verb('start over, from scratch, new dashboard, new report, another dashboard, rebuild, redo, buat ulang, mulai ulang, dari awal, dashboard baru, laporan baru');
const ONLY = verb('only, just, filter, limit to, focus on, hanya, khusus, saring, fokus ke, fokus pada, batasi');
const CLEAR = verb('clear filter, remove filter, clear the filter, remove the filter, reset filter, show everything, show all, hapus filter, bersihkan filter, hapus saringan, tampilkan semua, semua data');
const UNDO = verb('undo, go back, revert, urungkan, batalkan, kembalikan');
const INTO = verb('into, to, as, a, an, become, instead, jadi, menjadi, sebagai, ke, dalam bentuk');

/** Posisi pertama salah satu frasa, atau -1. */
function find(words: Word[], phrases: string[][], from = 0): { at: number; n: number } | null {
  for (let i = from; i < words.length; i++) for (const p of phrases) if (p.every((w, k) => words[i + k]?.base === w)) return { at: i, n: p.length };
  return null;
}

const GENERIC = new Set(['chart', 'graph', 'visual', 'diagram', 'grafik', 'the', 'this', 'that', 'by', 'per', 'of', 'and', 'dan', 'yang', 'itu', 'ini', 'each', 'setiap', 'with', 'most', 'dengan', 'please', 'tolong', 'page', 'halaman']);

/** Visual yang dimaksud: jenisnya disebut, atau kata-kata judulnya. */
export function pointsTo(words: Word[], types: VisualType[], page: Page, titles: (v: VisualConfig) => string): VisualConfig[] {
  // Judul di dalam tanda kutip menunjuk visualnya langsung.
  const same = (s: string) => s.trim().toLowerCase();
  const names = words.filter((w) => w.quoted).map((w) => same(w.raw));
  const exact = page.visuals.filter((v) => v.type !== 'text' && v.type !== 'button' && names.includes(same(titles(v))));
  if (exact.length) return exact;
  const said = new Set(words.flatMap((w) => (w.quoted ? splitWords(w.raw) : [w])).map((w) => w.base).filter((w) => w.length > 1 && !GENERIC.has(w)));
  const scored = page.visuals
    .filter((v) => v.type !== 'text' && v.type !== 'button')
    .map((v) => {
      const name = splitWords(titles(v)).map((w) => w.base).filter((w) => !GENERIC.has(w));
      const hits = new Set(name.filter((w) => said.has(w))).size;
      const kind = types.includes(v.type) || (types.includes('bar') && v.type === 'column') || (types.includes('kpi') && v.type === 'card');
      return { v, score: (kind ? 2.5 : types.length ? -1 : 0) + hits + (hits ? hits / Math.max(3, name.length) : 0), hits, kind };
    })
    .filter((x) => x.score > 0 && (x.hits || x.kind))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  return best ? scored.filter((x) => x.score > best.score - 0.34).map((x) => x.v) : [];
}

export function readEdit(text: string, context: { page: Page; catalog: Catalog; lang: Lang; titles(v: VisualConfig): string }): Edit {
  const { page, catalog, titles } = context;
  const words = splitWords(text);
  const ops = operatorsIn(words);
  const shapes = ops.filter((o) => o.op === 'shape').map((o) => ({ ...o, type: o.arg as VisualType }));
  const quoted = words.find((w) => w.quoted)?.raw;
  const charts = page.visuals.filter((v) => v.type !== 'text' && v.type !== 'button' && v.type !== 'slicer');
  const start = (p: string[][]) => {
    const hit = find(words, p);
    return hit && hit.at <= 3 ? hit : null;
  };

  if (start(UNDO) && words.length <= 4) return { kind: 'undo' };
  if (find(words, CLEAR) && words.length <= 6) return { kind: 'clear' };
  if (find(words, NEW)) return { kind: 'new', prompt: text };
  if (!charts.length) return { kind: 'new', prompt: text };

  const rename = start(RENAME);
  if (rename && quoted) {
    const target = pointsTo(words.filter((w) => !w.quoted), shapes.map((s) => s.type), page, titles);
    if (target.length > 1) return { kind: 'which', verb: 'rename', candidates: target.map((v) => v.id) };
    return { kind: 'rename', ...(target[0] ? { visualId: target[0].id } : {}), title: quoted };
  }

  const remove = start(REMOVE);
  if (remove) {
    const target = pointsTo(words.slice(remove.at + remove.n), shapes.map((s) => s.type), page, titles);
    const all = words.some((w) => ['all', 'every', 'both', 'semua', 'seluruh', 'kedua'].includes(w.base));
    if (target.length > 1 && !all) return { kind: 'which', verb: 'remove', candidates: target.map((v) => v.id) };
    return target.length ? { kind: 'remove', visualIds: target.map((v) => v.id) } : { kind: 'which', verb: 'remove', candidates: [] };
  }

  const reading = readPrompt(text, catalog, context.lang);
  const add = find(words, ADD);
  const themed = reading.dark !== undefined || reading.palette;
  if (themed && !reading.asks.length && !add) return { kind: 'theme', ...(reading.dark !== undefined ? { dark: reading.dark } : {}), ...(reading.palette ? { palette: reading.palette } : {}) };

  const shape = start(SHAPE);
  const last = shapes[shapes.length - 1];
  if (shape && last && !add) {
    // "make the donut a bar chart", "ubah porsi per negara jadi tabel": bentuk terakhir adalah tujuannya.
    const into = find(words, INTO, shape.at + 1);
    const before = words.slice(shape.at + 1, last.at);
    const target = pointsTo(before, shapes.slice(0, -1).map((s) => s.type), page, titles).filter((v) => v.type !== last.type && v.type !== 'slicer');
    const meant = (into !== null && into.at < last.at) || shapes.length > 1;
    if (target.length === 1 && meant) return { kind: 'shape', visualId: target[0]!.id, type: last.type };
    if (target.length > 1 && meant && before.length <= 8) return { kind: 'which', verb: 'shape', candidates: target.map((v) => v.id) };
  }

  const top = reading.asks.find((a) => a.top?.n);
  if (top && !add && reading.asks.length === 1 && (!top.measures.length || top.inherited) && !top.shape) {
    // "top 5 saja", "show 5 instead of 10"
    const ranked = charts.filter((v) => v.filters?.some((f) => f.filter.kind === 'topN') && (!top.by.length || Object.values(v.fields).flat().some((f) => f?.kind === 'column' && top.by.includes(`${f.tableId}|${f.column}`))));
    if (ranked.length === 1) return { kind: 'top', visualId: ranked[0]!.id, n: top.top!.n, ...(top.top!.dir === 'bottom' ? { dir: 'bottom' as const } : {}) };
    if (ranked.length > 1) return { kind: 'which', verb: 'top', candidates: ranked.map((v) => v.id) };
  }

  const narrow = (reading.filters.length > 0 || !!reading.time) && !reading.asks.some((a) => a.by.length || a.grain || a.shape || a.top || (a.measures.length && !a.inherited));
  if (narrow && !add && (find(words, ONLY) || words.length <= 6)) return { kind: 'filter', reading };

  if (add) return { kind: 'add', prompt: text };
  const whole = ops.some((o) => o.op === 'dashboard') || reading.asks.length >= 3 || !reading.grounded;
  return { kind: whole ? 'new' : 'add', prompt: text };
}
