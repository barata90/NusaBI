import { create } from 'zustand';
import type { Catalog } from '../composer/catalog';
import type { DateColumns, Note } from '../composer/design';
import type { Edit } from '../composer/edit';
import { code } from '../engine/again';
import { browserEngine } from '../engine/duckdb';
import { t, useLangStore } from '../i18n';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import { findVisual, useReportStore } from '../report/store';
import type { VisualConfig, VisualType } from '../report/types';
import { autoTitle } from '../visuals/chartEnv';
import { VisualQueryBuilder } from '../visuals/query';
import { describeError } from '../ui/errors';
import { composeDashboard, drawOnWorldMap, useComposerStore } from './composer';
import { beginHistoryGroup, endHistoryGroup, topHistoryGroup, undo } from './history';
import { revealVisual } from './reveal';

/**
 * Percakapan dengan mesin bawaan di panel asisten: membuat dashboard, menambah grafik, atau mengubah halaman yang terbuka dengan
 * kalimat biasa. Semuanya dihitung di browser; tidak ada kunci, biaya, atau kiriman ke luar.
 */

export interface Choice {
  label: string;
  run(): void;
}

export type TalkEntry =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'reply'; text: string; notes?: Note[]; choices?: Choice[]; /** Langkah undo yang dibuat jawaban ini. */ group?: string | null; failed?: boolean };

export const useTalkStore = create<{ entries: TalkEntry[]; busy: boolean }>(() => ({ entries: [], busy: false }));

const say = (entry: Omit<Extract<TalkEntry, { kind: 'reply' }>, 'id' | 'kind'>) => useTalkStore.setState((s) => ({ entries: [...s.entries, { id: newId('say'), kind: 'reply', ...entry }] }));

export function clearTalk(): void {
  useTalkStore.setState({ entries: [] });
}

const activePage = () => {
  const r = useReportStore.getState();
  return r.pages.find((p) => p.id === r.activePageId)!;
};

/** Nama sebuah visual seperti yang terlihat di halaman. */
export function visualName(v: VisualConfig): string {
  if (v.title?.trim()) return v.title.trim();
  try {
    const builder = new VisualQueryBuilder(modelSnapshot());
    return autoTitle(v, Object.fromEntries(Object.entries(v.fields).map(([well, refs]) => [well, refs!.map((r) => builder.resolve(r))])), t);
  } catch {
    return t(`vt.${v.type}`);
  }
}

let known: { version: number; lang: string; catalog: Catalog; dates?: DateColumns } | null = null;

export async function readModel(): Promise<{ catalog: Catalog; dates?: DateColumns }> {
  const { dataVersion, tables } = useModelStore.getState();
  const { lang } = useLangStore.getState();
  if (known?.version === dataVersion && known.lang === lang) return known;
  const [{ profileData }, { buildCatalog }, { datesOf }] = await Promise.all([code(() => import('../composer/profile')), code(() => import('../composer/catalog')), code(() => import('../composer/compose'))]);
  const model = modelSnapshot();
  const profile = await profileData(browserEngine, model);
  known = { version: dataVersion, lang, catalog: buildCatalog(profile, { lang, existing: model.measures }), dates: datesOf(tables, profile) };
  return known;
}

/** Menjalankan perubahan sebagai satu langkah undo dan mengembalikan pengenalnya. */
function step(change: () => void): string {
  const group = newId('talk');
  beginHistoryGroup(group);
  change();
  endHistoryGroup();
  return group;
}

const replace = (id: string, change: (v: VisualConfig) => VisualConfig) => {
  const found = findVisual(useReportStore.getState().pages, id);
  if (found) useReportStore.getState().replaceVisual(change(found.visual));
};

async function reshape(visual: VisualConfig, type: VisualType): Promise<void> {
  const { convertVisual } = await code(() => import('../composer/convert'));
  const next = convertVisual(visual, type);
  const name = visualName(visual);
  if (!next) return say({ text: t('talk.cannotShape', { name, type: t(`vt.${type}`) }), failed: true });
  const group = step(() => replace(visual.id, () => next));
  if (type === 'map') await drawOnWorldMap(visual.id);
  revealVisual(visual.id);
  say({ text: t('talk.shaped', { name, type: t(`vt.${type}`) }), group });
}

async function apply(edit: Edit, text: string): Promise<void> {
  const page = activePage();
  const visual = (id: string) => page.visuals.find((v) => v.id === id)!;
  const report = useReportStore.getState();
  switch (edit.kind) {
    case 'undo':
      await undo();
      return say({ text: t('talk.undone') });
    case 'theme':
      report.setTheme({ ...(edit.dark !== undefined ? { mode: edit.dark ? 'dark' : 'light' } : {}), ...(edit.palette ? { paletteId: edit.palette } : {}) });
      return say({ text: t('talk.themed') });
    case 'remove': {
      const names = edit.visualIds.map((id) => visualName(visual(id))).join('; ');
      const group = step(() => edit.visualIds.forEach((id) => useReportStore.getState().removeVisual(id)));
      return say({ text: t('talk.removed', { names }), group });
    }
    case 'shape':
      return reshape(visual(edit.visualId), edit.type);
    case 'top': {
      const v = visual(edit.visualId);
      const before = v.filters?.find((f) => f.filter.kind === 'topN');
      const was = before?.filter.kind === 'topN' ? before.filter.n : 0;
      const group = step(() =>
        replace(v.id, (x) => ({
          ...x,
          ...(x.title ? { title: x.title.replace(new RegExp(`\\b${was}\\b`), String(edit.n)) } : {}),
          options: { ...x.options, maxCategories: edit.n },
          filters: x.filters?.map((f) => (f.filter.kind === 'topN' ? { ...f, filter: { ...f.filter, n: edit.n, direction: edit.dir ?? f.filter.direction } } : f)),
        })),
      );
      revealVisual(v.id);
      return say({ text: t('talk.topped', { name: visualName(visual(v.id)), n: edit.n }), group });
    }
    case 'rename': {
      const target = edit.visualId ? visual(edit.visualId) : page.visuals.find((v) => v.type === 'text');
      if (!target) return say({ text: t('talk.nothing'), failed: true });
      const group = step(() => replace(target.id, (v) => (v.type === 'text' ? { ...v, options: { ...v.options, text: { ...v.options.text, heading: edit.title } } } : { ...v, title: edit.title })));
      revealVisual(target.id);
      return say({ text: t('talk.renamed', { name: edit.title }), group });
    }
    case 'clear': {
      const group = step(() => {
        useReportStore.getState().clearPageFilters(page.id);
        useReportStore.setState((s) => ({ filters: s.filters.filter((f) => f.locked), pages: s.pages.map((p) => (p.id === page.id ? { ...p, filters: p.filters?.filter((f) => f.locked) } : p)), revision: s.revision + 1 }));
      });
      return say({ text: t('talk.cleared'), group });
    }
    case 'filter': {
      const { catalog, dates } = await readModel();
      const { filterCards } = await code(() => import('../composer/design'));
      const time = edit.reading.time;
      const year = time?.kind === 'years' && time.from === time.to ? time.to : undefined;
      const slicer = year !== undefined ? page.visuals.find((v) => v.type === 'slicer' && v.options.required && v.selection?.kind === 'in' && typeof v.selection.values[0] === 'number') : undefined;
      const cards = filterCards(edit.reading, catalog, dates, newId, !!slicer);
      const group = step(() => {
        if (slicer) useReportStore.getState().setSelection(slicer.id, { kind: 'in', values: [year!] });
        if (cards.length) useReportStore.getState().setFilters({ level: 'page', pageId: page.id }, [...(page.filters ?? []).filter((f) => !cards.some((c) => c.field.tableId === f.field.tableId && c.field.column === f.field.column)), ...cards]);
      });
      const what = [...edit.reading.filters.map((f) => f.values.join(', ')), ...(year !== undefined ? [String(year)] : time ? [text] : [])].join('; ');
      return say({ text: t('talk.filtered', { what }), group: cards.length ? group : null });
    }
    case 'which': {
      const charts = page.visuals.filter((v) => !['text', 'button'].includes(v.type));
      const list = edit.candidates.length ? edit.candidates.map(visual) : charts;
      return say({
        text: t(edit.candidates.length ? 'talk.which' : 'talk.notFound'),
        choices: list.slice(0, 8).map((v) => ({ label: visualName(v), run: () => void answer(edit, v, text) })),
      });
    }
    case 'add':
    case 'new': {
      const made = await composeDashboard(edit.prompt, { add: edit.kind === 'add' });
      if (!made) return;
      if (!made.pages.length) return say({ text: t('talk.nothingAdded'), notes: made.notes, failed: true });
      const visuals = made.pages.reduce((n, p) => n + p.visuals, 0);
      if (edit.kind === 'add') revealVisual(activePage().visuals.find((v) => !page.visuals.some((x) => x.id === v.id))?.id);
      return say({ text: edit.kind === 'add' ? t('talk.added', { n: visuals }) : t('talk.built', { visuals, pages: made.pages.length, measures: made.measures }), notes: made.notes, group: made.group });
    }
  }
}

/** Pilihan pengguna atas "yang mana?". */
async function answer(edit: Extract<Edit, { kind: 'which' }>, v: VisualConfig, text: string): Promise<void> {
  const { operatorsIn } = await code(() => import('../composer/read'));
  const { splitWords } = await code(() => import('../composer/words'));
  const words = splitWords(text);
  if (edit.verb === 'remove') return apply({ kind: 'remove', visualIds: [v.id] }, text);
  const ops = operatorsIn(words);
  const shape = ops.filter((o) => o.op === 'shape').pop();
  if (edit.verb === 'shape' && shape) return apply({ kind: 'shape', visualId: v.id, type: shape.arg as VisualType }, text);
  const n = Number(words.find((w) => /^\d+$/.test(w.base))?.base);
  if (edit.verb === 'top' && n) return apply({ kind: 'top', visualId: v.id, n }, text);
  const quoted = words.find((w) => w.quoted)?.raw;
  if (edit.verb === 'rename' && quoted) return apply({ kind: 'rename', visualId: v.id, title: quoted }, text);
}

/** Satu pesan pengguna ke mesin bawaan. */
export async function talk(message: string): Promise<void> {
  const text = message.trim().slice(0, 2000);
  if (!text || useTalkStore.getState().busy || useComposerStore.getState().step) return;
  useTalkStore.setState((s) => ({ busy: true, entries: [...s.entries, { id: newId('say'), kind: 'user', text }] }));
  try {
    if (!useModelStore.getState().tables.length) {
      say({ text: t('composer.noData'), failed: true });
      return;
    }
    const { readEdit } = await code(() => import('../composer/edit'));
    const page = activePage();
    const edit: Edit = page.visuals.length ? readEdit(text, { page, catalog: (await readModel()).catalog, lang: useLangStore.getState().lang, titles: visualName }) : { kind: 'new', prompt: text };
    await apply(edit, text);
  } catch (e) {
    say({ text: t('composer.failed', { message: describeError(e, t) }), failed: true });
  } finally {
    useTalkStore.setState({ busy: false });
  }
}

/** Mengurungkan sebuah jawaban, selama belum ada perubahan lain sesudahnya. */
export async function undoTalk(group: string): Promise<void> {
  if (topHistoryGroup() !== group) return;
  await undo();
  say({ text: t('talk.undone') });
}
