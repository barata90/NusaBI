import { Fragment, useCallback, useEffect, useState } from 'react';
import { team, teamErrorText, type Run, type RunsView, type TeamReport } from '../../app/team';
import { confirmAction, toast } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import { Dialog } from '../common/Dialog';
import { StateMark } from '../govern/QualityTab';
import { dateText } from './TeamShell';

const MARK = { done: 'ok', held: 'stop', failed: 'stop' } as const;

/** Riwayat pembaruan sebuah laporan: kapan, berapa baris, aturan mana yang dilanggar, dan versi sebelumnya. */
export function Updates({ report, onClose }: { report: TeamReport; onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const [view, setView] = useState<RunsView | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/reports/${encodeURIComponent(report.id)}`;
  const load = useCallback(() => team<RunsView>('GET', `${path}/runs`).then(setView, (e: unknown) => toast('error', teamErrorText(e, t))), [path, t]);
  useEffect(() => void load(), [load]);

  const update = async (all = false) => {
    setBusy(true);
    try {
      const run = await team<Run>('POST', `${path}/refresh`, { all });
      toast(run.state === 'done' ? 'success' : 'warning', t(run.state === 'done' ? 'team.updates.finished' : 'team.updates.notUsed', { title: report.title }));
      await load();
    } catch (e) {
      toast('error', teamErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await confirmAction(t('team.updates.deleteAsk', { title: report.title }), true))) return;
    try {
      await team('DELETE', path);
      toast('success', t('team.updates.deleted', { title: report.title }));
      onClose();
    } catch (e) {
      toast('error', teamErrorText(e, t));
    }
  };
  const n = (v: number, digits = 0) => v.toLocaleString(locale, { maximumFractionDigits: digits });
  return (
    <Dialog
      wide
      title={t('team.updates.title', { title: report.title })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-danger mr-auto" onClick={() => void remove()}>
            {t('team.updates.delete')}
          </button>
          {view?.partly && (
            <button type="button" className="btn" onClick={() => void update(true)} disabled={busy || view.running} data-testid="update-all">
              {t('team.updates.all')}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void update()} disabled={busy || view?.running} data-testid="update-now">
            {busy || view?.running ? t('team.home.updating') : t('team.updates.now')}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-[var(--text-secondary)]">{view?.usage ? t('team.updates.usage', { n: view.usage.opened, people: view.usage.people }) : view && t('team.updates.notOpened')}</p>
      {view?.runs.length === 0 && <p>{t('team.updates.none')}</p>}
      {!!view?.runs.length && (
        <table className="gov-table" data-testid="team-runs">
          <thead>
            <tr>
              <th>{t('team.updates.when')}</th>
              <th>{t('team.updates.result')}</th>
              <th>{t('team.updates.rows')}</th>
              <th>{t('team.updates.rules')}</th>
              <th>{t('team.updates.took')}</th>
              <th>{t('team.updates.by')}</th>
            </tr>
          </thead>
          <tbody>
            {view.runs.map((r, i) => (
              <Fragment key={r.id}>
                <tr>
                  <td className="whitespace-nowrap">
                    {dateText(r.started, locale)}
                    {r.since && <small>{t('team.updates.times', { n: r.times ?? 1, since: new Date(r.since).toLocaleTimeString(locale, { timeStyle: 'short' }) })}</small>}
                  </td>
                  <td>
                    <StateMark state={MARK[r.state]} text={t(`team.updates.${r.state}`)} />
                  </td>
                  <td className="tabular-nums">
                    {r.state === 'done' ? n(r.rows) : ''}
                    {r.state === 'done' && r.read !== undefined && <small>{t('team.updates.read', { n: n(r.read) })}</small>}
                  </td>
                  <td className="tabular-nums">{r.rules.all ? `${r.rules.ok} / ${r.rules.all}` : ''}</td>
                  <td className="whitespace-nowrap tabular-nums">{t('team.updates.seconds', { n: n(r.seconds, 1) })}</td>
                  <td>{r.by ?? t('team.updates.schedule')}</td>
                </tr>
                {/* Alasan pembaruan terakhir langsung terlihat; yang lebih lama hanya bila ditahan atau gagal. */}
                {r.problems.length > 0 && (i === 0 || r.state !== 'done') && (
                  <tr>
                    <td colSpan={6} className="gov-examples">
                      <ul className="space-y-1">
                        {r.problems.map((p, k) => (
                          <li key={k} className="flex items-start gap-2 text-[13px]">
                            <StateMark state={p.stops ? 'stop' : 'note'} text={p.what} />
                            <span>{p.text}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {!!view?.versions.length && (
        <section className="mt-6">
          <h3 className="mb-2 font-semibold">{t('team.updates.versions')}</h3>
          <ul className="space-y-1 text-sm">
            {view.versions.map((v, i) => (
              <li key={v.id}>
                {t('team.updates.versionBy', { date: dateText(v.at, locale), name: v.by })}{' '}
                <a className="underline underline-offset-2" href={`/?report=${encodeURIComponent(report.id)}&edit${i === 0 ? '' : `&version=${v.id}`}`}>
                  {t('team.updates.versionOpen')}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}
