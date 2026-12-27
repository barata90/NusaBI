import { useEffect, useState } from 'react';
import { team, TeamError, teamErrorText, type MailView, type MailWish, type TeamReport } from '../../app/team';
import { toast } from '../../app/uiStore';
import { useT } from '../../i18n';
import { Dialog } from '../common/Dialog';

/** Laporan lewat email untuk diri sendiri: setiap hari, atau hanya bila sebuah angka melewati batas. */
export function MailDialog({ report, address, onClose }: { report: TeamReport; address: string | null; onClose(): void }) {
  const t = useT();
  const path = `/api/reports/${encodeURIComponent(report.id)}/mail`;
  const [view, setView] = useState<MailView | null>(null);
  const [wish, setWish] = useState<MailWish>({ attach: 'none' });
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!address) return;
    team<MailView>('GET', path).then(
      (v) => {
        setView(v);
        if (!v.wish) return;
        const { attach, page, only } = v.wish;
        setWish({ attach, ...(page ? { page } : {}), ...(only ? { only } : {}) });
        if (only) setLimit(String(v.figures.find((f) => f.id === only.measure)?.percent ? Number((only.value * 100).toPrecision(12)) : only.value));
      },
      (e: unknown) => setError(teamErrorText(e, t)),
    );
  }, [address, path, t]);
  const percent = view?.figures.find((f) => f.id === wish.only?.measure)?.percent ?? false;
  const value = Number(limit.replace(',', '.'));
  const ready = !!view && (!wish.only || (limit.trim() !== '' && Number.isFinite(value)));
  const complete = (): MailWish => (wish.only ? { ...wish, only: { ...wish.only, value: percent ? value / 100 : value } } : wish);

  const run = async (body: { wish: MailWish | null; now?: boolean }, done: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await team('PUT', path, body);
      done();
    } catch (e) {
      setError(e instanceof TeamError && e.code === 'mail' ? t('team.mail.failed', { message: e.message }) : teamErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    void run({ wish: complete() }, () => {
      toast('success', t('team.mail.saved', { title: report.title, address: address! }));
      onClose();
    });
  const stop = () =>
    void run({ wish: null }, () => {
      toast('success', t('team.mail.stopped', { title: report.title }));
      onClose();
    });

  return (
    <Dialog
      title={t('team.mail.title', { title: report.title })}
      onClose={onClose}
      footer={
        address && (
          <>
            {view?.wish && (
              <button type="button" className="btn btn-danger mr-auto" disabled={busy} onClick={stop}>
                {t('team.mail.stop')}
              </button>
            )}
            <button type="button" className="btn" disabled={busy || !ready} onClick={() => void run({ wish: complete(), now: true }, () => toast('success', t('team.mail.sent', { address })))} data-testid="mail-now">
              {busy ? t('team.mail.sending') : t('team.mail.now')}
            </button>
            <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={save} data-testid="mail-save">
              {t('team.mail.save')}
            </button>
          </>
        )
      }
    >
      {!address ? (
        <p>{t('team.mail.noAddress')}</p>
      ) : (
        <div className="space-y-5" data-testid="mail-form">
          <p className="max-w-[62ch] text-sm text-[var(--text-secondary)]">{t('team.mail.what', { address })}</p>
          <fieldset className="space-y-1.5 text-sm">
            <legend className="label">{t('team.mail.when')}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="mail-when" checked={!wish.only} onChange={() => setWish(({ only: _only, ...rest }) => rest)} />
              {t('team.mail.daily')}
            </label>
            {!!view?.figures.length && (
              <label className="flex items-center gap-2">
                <input type="radio" name="mail-when" checked={!!wish.only} onChange={() => setWish((w) => ({ ...w, only: { measure: view.figures[0]!.id, than: 'above', value: 0 } }))} />
                {t('team.mail.only')}
              </label>
            )}
          </fieldset>
          {wish.only && view && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_9rem]">
              <label className="text-sm">
                <span className="label">{t('team.mail.figure')}</span>
                <select className="input h-9" value={wish.only.measure} onChange={(e) => setWish({ ...wish, only: { ...wish.only!, measure: e.target.value } })}>
                  {view.figures.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="label">{t('team.mail.than')}</span>
                <select className="input h-9" value={wish.only.than} onChange={(e) => setWish({ ...wish, only: { ...wish.only!, than: e.target.value as 'above' | 'below' } })}>
                  <option value="above">{t('team.mail.above')}</option>
                  <option value="below">{t('team.mail.below')}</option>
                </select>
              </label>
              <label className="text-sm">
                <span className="label">{t(percent ? 'team.mail.limitPercent' : 'team.mail.limit')}</span>
                <input className="input h-9" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
              </label>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="label">{t('team.mail.page')}</span>
              <select className="input h-9" value={wish.page ?? ''} onChange={(e) => setWish(({ page: _page, ...rest }) => (e.target.value ? { ...rest, page: e.target.value } : rest))}>
                <option value="">{t('team.mail.allPages')}</option>
                {view?.pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="label">{t('team.mail.attach')}</span>
              <select className="input h-9" value={wish.attach} onChange={(e) => setWish({ ...wish, attach: e.target.value as MailWish['attach'] })}>
                {(['none', 'pptx', 'xlsx'] as const).map((a) => (
                  <option key={a} value={a}>
                    {t(`team.mail.${a}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
