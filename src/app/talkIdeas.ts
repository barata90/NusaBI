import { t, useLangStore } from '../i18n';
import { useReportStore } from '../report/store';
import { readModel, visualName } from './talk';

/** Kalimat yang pasti dimengerti mesin bawaan untuk data dan halaman yang terbuka. */
export async function suggestions(): Promise<string[]> {
  const { pages, activePageId, theme } = useReportStore.getState();
  const page = pages.find((p) => p.id === activePageId);
  const charts = page?.visuals.filter((v) => ['pie', 'bar', 'column', 'treemap'].includes(v.type)) ?? [];
  const { lang } = useLangStore.getState();
  const { catalog } = await readModel();
  const main = [...catalog.measures.values()].filter((m) => m.key !== 'target' && !m.key.startsWith('own:')).sort((a, b) => b.weight + (b.additive ? 15 : 0) - a.weight - (a.additive ? 15 : 0))[0];
  if (!main) return [];
  // Nama di dalam kurung hanya membedakannya dari rumus yang sudah ada; dalam kalimat tidak diperlukan.
  const plain = main.name[lang].replace(/\s*\([^)]*\)$/, '');
  const measure = plain.charAt(0).toLowerCase() + plain.slice(1);
  if (!page?.visuals.length) return [t('talk.try.overview'), ...(catalog.times.has(main.tableId) ? [t('talk.try.forecast', { measure })] : [])];
  const used = new Set(page.visuals.flatMap((v) => Object.values(v.fields).flat()).map((f) => (f?.kind === 'column' ? `${f.tableId}|${f.column}` : '')));
  const by = catalog.dimensions.find((d) => !used.has(d.key) && d.column.role === 'category' && d.column.distinct >= 3 && d.column.distinct <= 40) ?? catalog.dimensions.find((d) => d.column.distinct >= 3 && d.column.distinct <= 40);
  return [
    ...(by ? [t('talk.try.add', { measure, by: by.name[lang].toLowerCase() })] : []),
    ...(catalog.times.has(main.tableId) ? [t('talk.try.forecast', { measure })] : []),
    ...(charts[0] ? [t('talk.try.shape', { name: visualName(charts[0]) })] : []),
    ...(theme.mode === 'dark' ? [] : [t('talk.try.dark')]),
  ];
}
