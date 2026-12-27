import { useEffect, useState } from 'react';
import { publishToTeam } from '../../app/actions';
import { setTeamDialog, team, teamErrorText, useTeamStore, type PeopleView, type RunsView, type Schedule } from '../../app/team';
import { toast } from '../../app/uiStore';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { isGeneratedTable, type DatabaseSource } from '../../model/types';
import { Dialog } from '../common/Dialog';
import { RoleSelect } from './People';

type When = 'manual' | 'daily' | 'weekdays' | 'hourly';
const whenOf = (s: Schedule | null): When => (!s ? 'manual' : 'minutes' in s ? 'hourly' : s.days ? 'weekdays' : 'daily');

/** Menunggu data laporan yang baru terbit selesai dimuat, lalu memberi tahu hasilnya. */
async function follow(id: string, title: string, say: ReturnType<typeof useT>): Promise<void> {
  for (let i = 0; i < 600; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const v = await team<RunsView>('GET', `/api/reports/${encodeURIComponent(id)}/runs`).catch(() => null);
    if (!v || v.running || !v.runs.length) continue;
    const run = v.runs[0]!;
    toast(run.state === 'done' ? 'success' : 'warning', say(run.state === 'done' ? 'team.updates.finished' : 'team.updates.notUsed', { title }));
    for (const p of run.problems.filter((x) => x.stops).slice(0, 3)) toast('error', `${p.what}: ${p.text}`);
    return;
  }
}

type Recent = NonNullable<DatabaseSource['recent']>;
const MINUTES = [1, 2, 5, 10, 15, 30, 60];

/** Judul, jadwal pembaruan, dan siapa yang boleh membaca. */
export function PublishDialog() {
  const t = useT();
  const { editing, me } = useTeamStore();
  const tables = useModelStore((s) => s.tables);
  const roles = useModelStore((s) => s.govern.roles);
  const [title, setTitle] = useState(editing?.title ?? '');
  const [fresh, setFresh] = useState(!editing);
  const [when, setWhen] = useState<When>(editing ? whenOf(editing.schedule) : 'daily');
  const [at, setAt] = useState(editing?.schedule && 'at' in editing.schedule ? editing.schedule.at : '06:30');
  const [live, setLive] = useState<number | null>(editing?.live ?? null);
  const [recent, setRecent] = useState<Record<string, Recent | undefined>>(() => Object.fromEntries(tables.map((x) => [x.id, x.source.database?.recent])));
  const [partly, setPartly] = useState<Set<string>>(new Set());
  const [view, setView] = useState<PeopleView | null>(null);
  const [readers, setReaders] = useState<Record<string, string | null>>({});
  useEffect(() => {
    team<PeopleView>('GET', '/api/people').then(setView, (e: unknown) => toast('error', teamErrorText(e, t)));
    team<Array<{ id: string; partly: boolean }>>('GET', '/api/databases').then((all) => setPartly(new Set(all.filter((d) => d.partly).map((d) => d.id))), () => undefined);
  }, [t]);
  const big = tables.flatMap((x) => {
    const dates = (x.rawColumns ?? x.columns).filter((c) => c.dataType === 'date' || c.dataType === 'datetime').map((c) => c.name);
    return x.source.format === 'database' && x.source.database?.table && partly.has(x.source.database.connection) && dates.length ? [{ table: x, dates }] : [];
  });
  const files = tables.filter((x) => !isGeneratedTable(x) && x.source.format !== 'database');
  const others = view?.people.filter((p) => p.name !== me?.name && !p.rights.edits) ?? [];
  const id = fresh ? undefined : editing?.id;

  const go = async () => {
    const schedule: Schedule | null = when === 'manual' ? null : when === 'hourly' ? { minutes: 60 } : { at, ...(when === 'weekdays' ? { days: [1, 2, 3, 4, 5] } : {}) };
    for (const { table } of big) {
      const wanted = recent[table.id];
      if (JSON.stringify(wanted) === JSON.stringify(table.source.database!.recent)) continue;
      const { recent: _old, ...database } = table.source.database!;
      useModelStore.getState().updateTable(table.id, { source: { ...table.source, database: { ...database, ...(wanted ? { recent: wanted } : {}) } } });
    }
    setTeamDialog(null);
    const made = await publishToTeam(title.trim(), schedule, live, id, readers);
    if (made) void follow(made, title.trim(), t);
  };
  return (
    <Dialog
      title={t('team.publish.title')}
      onClose={() => setTeamDialog(null)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setTeamDialog(null)}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!title.trim() || !tables.length} onClick={() => void go()} data-testid="publish-go">
            {t('team.publish.go')}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {editing && (
          <fieldset className="space-y-1.5 text-sm">
            <legend className="label">{t('team.publish.where')}</legend>
            {[false, true].map((f) => (
              <label key={String(f)} className="flex items-center gap-2">
                <input type="radio" name="where" checked={fresh === f} onChange={() => setFresh(f)} />
                {f ? t('team.publish.fresh') : t('team.publish.replace', { title: editing.title })}
              </label>
            ))}
          </fieldset>
        )}
        <div>
          <label className="label" htmlFor="publish-title">
            {t('team.publish.name')}
          </label>
          <input id="publish-title" className="input h-9" value={title} onChange={(e) => setTitle(e.target.value)} data-autofocus />
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="label" htmlFor="publish-when">
              {t('team.publish.when')}
            </label>
            <select id="publish-when" className="input h-9" value={when} onChange={(e) => setWhen(e.target.value as When)}>
              {(['daily', 'weekdays', 'hourly', 'manual'] as const).map((w) => (
                <option key={w} value={w}>
                  {t(`team.publish.${w}`)}
                </option>
              ))}
            </select>
          </div>
          {(when === 'daily' || when === 'weekdays') && (
            <div className="w-32">
              <label className="label" htmlFor="publish-at">
                {t('team.publish.at')}
              </label>
              <input id="publish-at" type="time" className="input h-9" value={at} onChange={(e) => setAt(e.target.value || '06:30')} />
            </div>
          )}
        </div>
        <div className="text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={live !== null} onChange={(e) => setLive(e.target.checked ? 5 : null)} aria-describedby="publish-live-hint" data-testid="publish-live" />
            <span>
              {t('team.publish.live')}
              <span id="publish-live-hint" className="block text-[13px] text-[var(--text-muted)]">
                {t('team.publish.liveHint')}
              </span>
            </span>
          </label>
          {live !== null && (
            <select className="input mt-2 ml-6 h-9 w-48" value={live} onChange={(e) => setLive(Number(e.target.value))} aria-label={t('team.publish.live')}>
              {MINUTES.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? t('team.publish.every1') : t('team.publish.every', { n })}
                </option>
              ))}
            </select>
          )}
        </div>
        {files.length > 0 && <p className="rounded-md bg-[var(--warning-soft)] px-3 py-2 text-[13px] text-[var(--warning-text)]">{t('team.publish.files', { names: files.map((x) => x.name).join(', ') })}</p>}
        <fieldset>
          <legend className="label">{t('team.publish.who')}</legend>
          <p className="mb-2 text-[13px] text-[var(--text-muted)]">{others.length ? t('team.publish.whoHint') : view && t('team.publish.noOne')}</p>
          <div className="space-y-2" data-testid="publish-readers">
            {others.map((p) => (
              <label key={p.name} className="grid grid-cols-[minmax(0,1fr)_14rem] items-center gap-3 text-sm">
                <span className="truncate">{p.title}</span>
                <RoleSelect roles={roles} value={p.name in readers ? readers[p.name]! : id ? (p.reads[id] ?? null) : null} onChange={(v) => setReaders((r) => ({ ...r, [p.name]: v }))} />
              </label>
            ))}
          </div>
        </fieldset>
        {big.length > 0 && (
          <details className="text-sm" open={big.some(({ table }) => table.source.database!.recent) || undefined}>
            <summary className="cursor-pointer font-medium" data-testid="publish-big">
              {t('team.publish.big')}
            </summary>
            <p className="my-2 text-[13px] text-[var(--text-muted)]">{t('team.publish.bigHint')}</p>
            <div className="space-y-2" data-testid="publish-recent">
              {big.map(({ table, dates }) => {
                const r = recent[table.id];
                const set = (next: Recent | undefined) => setRecent((all) => ({ ...all, [table.id]: next }));
                return (
                  <div key={table.id} className="grid grid-cols-[minmax(0,1fr)_13rem_6.5rem] items-center gap-3">
                    <label htmlFor={`recent-${table.id}`} className="truncate">
                      {table.name}
                    </label>
                    <select id={`recent-${table.id}`} className="input h-9" value={r?.column ?? ''} onChange={(e) => set(e.target.value ? { column: e.target.value, days: r?.days ?? 35 } : undefined)}>
                      <option value="">{t('team.publish.allRows')}</option>
                      {dates.map((column) => (
                        <option key={column} value={column}>
                          {t('team.publish.recentBy', { column })}
                        </option>
                      ))}
                    </select>
                    {r && (
                      <span className="flex items-center gap-2">
                        <input type="number" min={1} max={3650} className="input h-9 w-16 px-2" value={r.days} onChange={(e) => set({ ...r, days: Math.max(1, Math.round(Number(e.target.value)) || 1) })} aria-label={t('team.publish.days', { name: table.name })} />
                        {t('team.publish.dayUnit')}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </details>
        )}
      </div>
    </Dialog>
  );
}
