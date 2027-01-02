import { useMemo, useState } from 'react';
import { download } from '../../app/actions';
import { catalogCsv, catalogHtml, catalogItems, type CatalogItem } from '../../govern/catalog';
import { reach, type Lineage } from '../../govern/lineage';
import type { CatalogEntry, EntryStatus, Sensitivity } from '../../govern/types';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { useReportStore } from '../../report/store';
import { Icon } from '../common/Icon';

const STATUS: EntryStatus[] = ['certified', 'checked', 'draft'];
const SENSITIVITY: Sensitivity[] = ['public', 'internal', 'personal'];

/** Kamus: arti, penanggung jawab, status, dan kerahasiaan setiap tabel, kolom, dan measure. */
export function CatalogTab({ lineage, onFollow }: { lineage: Lineage; onFollow(id: string): void }) {
  const t = useT();
  const locale = useLocale();
  const model = useModelStore();
  const pages = useReportStore((s) => s.pages);
  const [find, setFind] = useState('');
  const items = useMemo(() => catalogItems(model), [model]);
  const [picked, setPicked] = useState<string>(() => items.find((i) => i.kind === 'measure')?.id ?? items[0]?.id ?? '');
  const needle = find.trim().toLowerCase();
  const shown = needle ? items.filter((i) => `${i.name} ${i.owner} ${i.entry.description ?? ''}`.toLowerCase().includes(needle)) : items;
  const item = items.find((i) => i.id === picked);
  const described = items.filter((i) => i.entry.description).length;
  const save = (id: string, patch: Partial<CatalogEntry>) =>
    model.setGovern((g) => {
      const next: CatalogEntry = { ...g.entries[id], ...patch };
      for (const k of Object.keys(next) as Array<keyof CatalogEntry>) if (!next[k]) delete next[k];
      const entries = { ...g.entries, [id]: next };
      if (!Object.keys(next).length) delete entries[id];
      return { ...g, entries };
    });
  const kindName = (k: CatalogItem['kind']) => t(`cat.kind.${k}`);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(260px,340px)_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-[var(--border)]">
        <div className="p-3 pb-2">
          <input className="input h-9" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('cat.search')} aria-label={t('cat.search')} />
          <p className="mt-2 text-[13px] text-[var(--text-muted)]">{t('cat.progress', { n: described, all: items.length })}</p>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" data-testid="catalog-list">
          {shown.slice(0, 600).map((i) => (
            <li key={i.id}>
              <button
                type="button"
                className={`flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left text-sm ${i.kind === 'table' ? 'mt-2 font-semibold' : 'pl-5'} ${i.id === picked ? 'bg-[var(--selected)]' : 'hover:bg-[var(--hover)]'}`}
                aria-current={i.id === picked ? 'true' : undefined}
                onClick={() => setPicked(i.id)}
              >
                <span className="min-w-0 flex-1 truncate">{i.name}</span>
                {i.entry.status === 'certified' && <span className="text-[12px] font-semibold text-[var(--accent-text)]">{t('cat.status.certified')}</span>}
                {i.kind === 'measure' && <Icon name="sigma" size={13} className="shrink-0 self-center text-[var(--text-muted)]" />}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2 border-t border-[var(--border)] p-3">
          <button type="button" className="btn h-8 text-[13px]" onClick={() => download(new Blob(['\ufeff', catalogCsv(model, lineage, t)], { type: 'text/csv' }), `${t('cat.file')}.csv`)}>
            {t('cat.export')}
          </button>
          <button type="button" className="btn h-8 text-[13px]" onClick={() => download(new Blob([catalogHtml(model, pages, lineage, t, locale)], { type: 'text/html' }), `${t('cat.fileDoc')}.html`)}>
            {t('cat.exportDoc')}
          </button>
        </div>
      </div>
      {item && (
        <div className="min-h-0 overflow-y-auto p-5" key={item.id}>
          <p className="text-[13px] text-[var(--text-muted)]">{[kindName(item.kind), item.owner, item.type].filter(Boolean).join(', ')}</p>
          <h2 className="text-xl font-bold tracking-tight">{item.name}</h2>
          <div className="mt-4 grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-3">
            <label className="label md:col-span-3">
              {t('cat.description')}
              <textarea className="input mt-1 min-h-20 py-2 font-normal" defaultValue={item.entry.description ?? ''} onBlur={(e) => save(item.id, { description: e.target.value.trim() })} data-testid="catalog-description" />
            </label>
            {item.column && (
              <label className="label md:col-span-3">
                {t('cat.label')}
                <input className="input mt-1 h-9 font-normal" defaultValue={item.column.label} placeholder={item.column.name} onBlur={(e) => model.setColumnLabel(item.column!.tableId, item.column!.name, e.target.value)} data-testid="catalog-label" />
              </label>
            )}
            <label className="label">
              {t('cat.owner')}
              <input className="input mt-1 h-9 font-normal" defaultValue={item.entry.owner ?? ''} onBlur={(e) => save(item.id, { owner: e.target.value.trim() })} />
            </label>
            <label className="label">
              {t('cat.status')}
              <select className="input mt-1 h-9 font-normal" value={item.entry.status ?? ''} onChange={(e) => save(item.id, { status: (e.target.value || undefined) as EntryStatus | undefined })} data-testid="catalog-status">
                <option value="">{t('cat.status.none')}</option>
                {STATUS.map((s) => (
                  <option key={s} value={s}>
                    {t(`cat.status.${s}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="label">
              {t('cat.sensitivity')}
              <select className="input mt-1 h-9 font-normal" value={item.entry.sensitivity ?? ''} onChange={(e) => save(item.id, { sensitivity: (e.target.value || undefined) as Sensitivity | undefined })}>
                <option value="">{t('cat.sensitivity.none')}</option>
                {SENSITIVITY.map((s) => (
                  <option key={s} value={s}>
                    {t(`cat.sensitivity.${s}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {item.formula && (
            <div className="mt-5 max-w-3xl">
              <h3 className="label">{t('cat.formula')}</h3>
              <pre className="overflow-x-auto rounded-md bg-[var(--surface-2)] p-3 text-[13px] whitespace-pre-wrap">{item.formula}</pre>
            </div>
          )}
          <Uses title={t('cat.from')} ids={[...reach(lineage, item.id, 'up')]} lineage={lineage} kinds={['source', 'table', 'measure']} onFollow={onFollow} />
          <Uses title={t('cat.used')} ids={[...reach(lineage, item.id, 'down')]} lineage={lineage} kinds={['measure', 'visual', 'page']} empty={t('cat.unused')} onFollow={onFollow} />
        </div>
      )}
    </div>
  );
}

function Uses({ title, ids, lineage, kinds, empty, onFollow }: { title: string; ids: string[]; lineage: Lineage; kinds: string[]; empty?: string; onFollow(id: string): void }) {
  const t = useT();
  const nodes = ids.map((i) => lineage.nodes.get(i)!).filter((n) => n && kinds.includes(n.kind));
  if (!nodes.length && !empty) return null;
  return (
    <div className="mt-5 max-w-3xl">
      <h3 className="label">{title}</h3>
      {nodes.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{empty}</p>}
      <ul className="flex flex-wrap gap-1.5">
        {nodes.slice(0, 40).map((n) => (
          <li key={n.id}>
            <button type="button" className="rounded-md border border-[var(--border)] px-2 py-1 text-[13px] hover:bg-[var(--hover)]" onClick={() => onFollow(n.id)}>
              <span className="text-[var(--text-muted)]">{t(`cat.kind.${n.kind}`)}</span> {n.name}
            </button>
          </li>
        ))}
        {nodes.length > 40 && <li className="px-2 py-1 text-[13px] text-[var(--text-muted)]">{t('lin.more', { n: nodes.length - 40 })}</li>}
      </ul>
    </div>
  );
}
