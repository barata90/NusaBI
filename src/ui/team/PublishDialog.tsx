import { useEffect, useState } from 'react';
import { publishToTeam } from '../../app/actions';
import { setTeamDialog, team, teamErrorText, useTeamStore, type PeopleView, type RunsView, type Schedule } from '../../app/team';
import { toast } from '../../app/uiStore';
import { useT } from '../../i18n';
import { isGeneratedTable } from '../../model/types';
import { useModelStore } from '../../model/store';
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
  const [view, setView] = useState<PeopleView | null>(null);
  const [readers, setReaders] = useState<Record<string, string | null>>({});
  useEffect(() => {
    team<PeopleView>('GET', '/api/people').then(setView, (e: unknown) => toast('error', teamErrorText(e, t)));
  }, [t]);
  const files = tables.filter((x) => !isGeneratedTable(x) && x.source.format !== 'database');
  const others = view?.people.filter((p) => p.name !== me?.name && !p.rights.edits) ?? [];
  const id = fresh ? undefined : editing?.id;

  const go = async () => {
    const schedule: Schedule | null = when === 'manual' ? null : when === 'hourly' ? { minutes: 60 } : { at, ...(when === 'weekdays' ? { days: [1, 2, 3, 4, 5] } : {}) };
    setTeamDialog(null);
    const made = await publishToTeam(title.trim(), schedule, id, readers);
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
      </div>
    </Dialog>
  );
}
