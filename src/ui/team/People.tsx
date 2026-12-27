import { useCallback, useEffect, useState } from 'react';
import { team, TeamError, teamErrorText, useTeamStore, type PeopleView, type PersonRow } from '../../app/team';
import { confirmAction, toast } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import { Dialog } from '../common/Dialog';
import { dateText } from './TeamShell';

type Level = 'reader' | 'editor' | 'admin';
const levelOf = (p: Pick<PersonRow, 'admin' | 'edits'>): Level => (p.admin ? 'admin' : p.edits ? 'editor' : 'reader');

/** Orang, cara mereka masuk, dan laporan yang boleh mereka baca. */
export function People() {
  const t = useT();
  const locale = useLocale();
  const admin = useTeamStore((s) => s.me!.admin);
  const [view, setView] = useState<PeopleView | null>(null);
  const [open, setOpen] = useState<PersonRow | 'new' | null>(null);
  const [once, setOnce] = useState<{ name: string; password: string } | null>(null);
  const load = useCallback(() => team<PeopleView>('GET', '/api/people').then(setView, (e: unknown) => toast('error', teamErrorText(e, t))), [t]);
  useEffect(() => void load(), [load]);

  const reads = (p: PersonRow) => {
    if (p.rights.edits) return t('team.people.readsAll');
    const names = view!.reports.flatMap((r) => {
      const role = p.rights.reads[r.id];
      if (!role) return [];
      const name = view!.roles[r.id]?.find((x) => x.id === role)?.name;
      return [role === '*' ? r.title : `${r.title} (${name ?? role})`];
    });
    return names.join(', ') || '-';
  };
  return (
    <>
      <div className="team-title">
        <h2>{t('team.people.title')}</h2>
        {admin && (
          <button type="button" className="team-button main" onClick={() => setOpen('new')} data-testid="add-person">
            {t('team.people.add')}
          </button>
        )}
      </div>
      {once && (
        <div className="team-once" role="status" data-testid="once">
          <p>{t('team.people.once', { name: once.name })}</p>
          <p>
            <code>{once.password}</code>
            <button type="button" onClick={() => void navigator.clipboard.writeText(once.password).then(() => toast('success', t('team.people.copied')))}>
              {t('team.people.copy')}
            </button>
          </p>
          <p>{t('team.people.onceHint')}</p>
        </div>
      )}
      {view && (
        <div className="overflow-x-auto">
          <table className="gov-table team-people" data-testid="team-people">
            <thead>
              <tr>
                <th>{t('team.people.full')}</th>
                <th>{t('team.people.can')}</th>
                <th>{t('team.people.reads')}</th>
                <th>{t('team.people.how')}</th>
                <th>{t('team.people.seen')}</th>
                {admin && <th />}
              </tr>
            </thead>
            <tbody>
              {view.people.map((p) => (
                <tr key={p.name}>
                  <td>
                    <b>{p.title}</b>
                    {p.title !== p.name && <span className="block text-[13px] text-[var(--text-muted)]">{[p.name, p.email].filter(Boolean).join(', ')}</span>}
                  </td>
                  <td>{t(`team.people.${levelOf(p.rights)}`)}</td>
                  <td>{reads(p)}</td>
                  <td>{p.company ? t('team.people.withCompany', { name: view.company ?? '' }) : t('team.people.withPassword')}</td>
                  <td>{p.seen ? dateText(p.seen, locale) : t('team.people.never')}</td>
                  {admin && (
                    <td className="text-right">
                      <button type="button" className="underline underline-offset-2" onClick={() => setOpen(p)} aria-label={`${t('team.home.edit')} ${p.title}`}>
                        {t('team.home.edit')}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && view && (
        <PersonDialog
          view={view}
          person={open === 'new' ? null : open}
          onClose={() => setOpen(null)}
          onSaved={(made) => {
            setOpen(null);
            setOnce(made);
            void load();
          }}
        />
      )}
    </>
  );
}

function PersonDialog({ view, person, onClose, onSaved }: { view: PeopleView; person: PersonRow | null; onClose(): void; onSaved(once: { name: string; password: string } | null): void }) {
  const t = useT();
  const [name, setName] = useState(person?.name ?? '');
  const [title, setTitle] = useState(person?.title ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [level, setLevel] = useState<Level>(person ? levelOf(person) : 'reader');
  const [reads, setReads] = useState<Record<string, string>>(person?.reads ?? {});
  const [company, setCompany] = useState(person?.company ?? false);
  const [error, setError] = useState<string | null>(null);
  const path = `/api/people/${encodeURIComponent(name)}`;

  const run = async (work: () => Promise<{ name: string; password: string } | null>) => {
    try {
      onSaved(await work());
    } catch (e) {
      setError(e instanceof TeamError && e.code === 'lastAdmin' ? t('team.people.last') : e instanceof TeamError && e.code === 'badName' ? t('team.people.badName') : e instanceof TeamError && e.code === 'badEmail' ? t('team.people.badEmail') : teamErrorText(e, t));
    }
  };
  const save = () => {
    if (!person && view.people.some((p) => p.name === name)) return setError(t('team.people.taken'));
    if (!/^[a-z0-9][a-z0-9._@+-]+$/.test(name)) return setError(t('team.people.badName'));
    void run(async () => {
      const { once } = await team<{ once: string | null }>('PUT', path, { title: title || name, ...(company ? {} : { email: email.trim() }), admin: level === 'admin', edits: level !== 'reader', reads, company });
      toast('success', t('team.people.saved', { name: title || name }));
      return once ? { name: title || name, password: once } : null;
    });
  };
  const again = () => void run(async () => ({ name: person!.title, password: (await team<{ once: string }>('POST', `${path}/password`)).once }));
  const remove = async () => {
    if (!(await confirmAction(t('team.people.removeAsk', { name: person!.title }), true))) return;
    await run(async () => {
      await team('DELETE', path);
      return null;
    });
  };

  return (
    <Dialog
      title={person ? person.title : t('team.people.add')}
      onClose={onClose}
      footer={
        <>
          {person && (
            <button type="button" className="btn btn-danger mr-auto" onClick={() => void remove()}>
              {t('team.people.remove')}
            </button>
          )}
          {person && !person.company && (
            <button type="button" className="btn" onClick={again}>
              {t('team.people.newPassword')}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={save} data-testid="save-person">
            {t('team.people.save')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {!person && (
          <div>
            <label className="label" htmlFor="person-name">
              {t('team.people.name')}
            </label>
            <input id="person-name" className="input h-9" value={name} onChange={(e) => setName(e.target.value.trim().toLowerCase())} autoCapitalize="none" spellCheck={false} data-autofocus aria-describedby="person-name-hint" />
            <p id="person-name-hint" className="mt-1 text-[13px] text-[var(--text-muted)]">
              {t('team.people.nameHint')}
            </p>
          </div>
        )}
        <div>
          <label className="label" htmlFor="person-title">
            {t('team.people.full')}
          </label>
          <input id="person-title" className="input h-9" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        {view.mail && !company && (
          <div>
            <label className="label" htmlFor="person-email">
              {t('team.people.email')}
            </label>
            <input id="person-email" type="email" className="input h-9" value={email} onChange={(e) => setEmail(e.target.value)} aria-describedby="person-email-hint" />
            <p id="person-email-hint" className="mt-1 text-[13px] text-[var(--text-muted)]">
              {t('team.people.emailHint')}
            </p>
          </div>
        )}
        {!person && view.company && (
          <div>
            <label className="label" htmlFor="person-how">
              {t('team.people.how')}
            </label>
            <select id="person-how" className="input h-9" value={company ? 'company' : 'password'} onChange={(e) => setCompany(e.target.value === 'company')}>
              <option value="password">{t('team.people.withPassword')}</option>
              <option value="company">{t('team.people.withCompany', { name: view.company })}</option>
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="person-level">
            {t('team.people.can')}
          </label>
          <select id="person-level" className="input h-9" value={level} onChange={(e) => setLevel(e.target.value as Level)}>
            {(['reader', 'editor', 'admin'] as const).map((l) => (
              <option key={l} value={l}>
                {t(`team.people.${l}`)}
              </option>
            ))}
          </select>
        </div>
        {level === 'reader' && view.reports.length > 0 && (
          <fieldset>
            <legend className="label">{t('team.people.reads')}</legend>
            <div className="space-y-2">
              {view.reports.map((r) => (
                <label key={r.id} className="grid grid-cols-[minmax(0,1fr)_14rem] items-center gap-3 text-sm">
                  <span className="truncate">{r.title}</span>
                  <RoleSelect roles={view.roles[r.id] ?? []} value={reads[r.id] ?? null} onChange={(v) => setReads(({ [r.id]: _gone, ...rest }) => (v ? { ...rest, [r.id]: v } : rest))} />
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {!!person?.groups?.length && <p className="text-[13px] text-[var(--text-muted)]">{t('team.people.group', { groups: person.groups.join(', ') })}</p>}
        {error && (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Tidak boleh, semua baris, atau hanya baris sebuah peran. */
export function RoleSelect({ roles, value, onChange, label }: { roles: Array<{ id: string; name: string }>; value: string | null; onChange(v: string | null): void; label?: string }) {
  const t = useT();
  return (
    <select className="input h-8" value={value ?? ''} aria-label={label} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{t('team.publish.no')}</option>
      <option value="*">{t('team.publish.everything')}</option>
      {roles.map((r) => (
        <option key={r.id} value={r.id}>
          {t('team.home.role', { role: r.name })}
        </option>
      ))}
    </select>
  );
}
