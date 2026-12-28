import { Suspense, useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { later } from '../common/later';
import { showTeam } from '../../app/publish';
import { changePassword, companyAddress, signIn, signOut, team, TeamError, teamErrorText, useTeamStore, type TeamReport } from '../../app/team';
import { LANGS, useLangStore, useLocale, useT, type Lang } from '../../i18n';
import { Dialog } from '../common/Dialog';
import { Menu } from '../common/Menu';
import { Overlays } from '../common/Overlays';
import { StateMark } from '../govern/QualityTab';

const People = later(() => import('./People').then((m) => ({ default: m.People })));
const MailDialog = later(() => import('./MailDialog').then((m) => ({ default: m.MailDialog })));
const Updates = later(() => import('./Updates').then((m) => ({ default: m.Updates })));

/** Di luar laporan: masuk, daftar laporan, dan pengelolaan orang. */
export function TeamShell() {
  const { me, info } = useTeamStore();
  if (!info) return null;
  return (
    <div className="reader team flex h-full flex-col">
      {!me ? <SignIn /> : me.change ? <NewPassword /> : new URLSearchParams(location.search).has('people') && me.edits ? <Frame tab="people">{<Suspense fallback={null}><People /></Suspense>}</Frame> : <Frame tab="home">{<Home />}</Frame>}
      <Overlays />
    </div>
  );
}

const locale = (iso: string, lang: string) => new Date(iso).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' });
export const dateText = locale;

function LangSelect() {
  const t = useT();
  const { lang, setLang } = useLangStore();
  return (
    <select className="team-lang" value={lang} aria-label={t('lang.label')} onChange={(e) => setLang(e.target.value as Lang)}>
      {LANGS.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

// ------------------------------------------------------------------ Masuk

function Gate({ title, children }: { title: string; children: ReactNode }) {
  const info = useTeamStore((s) => s.info)!;
  return (
    <main id="main" className="team-gate">
      <div className="team-gate-name">
        <h1>{info.title}</h1>
        <p>
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />
          <b>NusaBI</b>
          <LangSelect />
        </p>
      </div>
      <section aria-labelledby="gate-title">
        <h2 id="gate-title">{title}</h2>
        {children}
      </section>
    </main>
  );
}

function SignIn() {
  const t = useT();
  const { info, notice } = useTeamStore();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(name.trim(), password);
      await showTeam();
    } catch (x) {
      if (x instanceof TeamError && x.code === 'wait') setWait(x.detail.seconds ?? 15);
      else setError(x instanceof TeamError && x.code === 'wrong' ? t('team.signIn.wrong') : teamErrorText(x, t));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };
  const said = wait > 0 ? t('team.signIn.wait', { n: wait }) : (error ?? notice);
  return (
    <Gate title={t('team.signIn.title')}>
      {info!.company && (
        <>
          <a className="team-button main" href={companyAddress()} data-testid="company-sign-in">
            {t('team.signIn.company', { name: info!.company })}
          </a>
          <p className="team-or">{t('team.signIn.or')}</p>
        </>
      )}
      <form onSubmit={(e) => void go(e)}>
        <label>
          {t('team.signIn.name')}
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus={!info!.company} />
        </label>
        <label>
          {t('team.signIn.password')}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        <p className="team-said" role="alert">
          {said}
        </p>
        <button type="submit" className={`team-button ${info!.company ? '' : 'main'}`} disabled={busy || wait > 0}>
          {busy ? t('team.signIn.busy') : t('team.signIn.go')}
        </button>
      </form>
    </Gate>
  );
}

/** Kata sandi baru: di layar penuh sesudah kata sandi sekali pakai, atau di dialog kapan saja. */
function PasswordForm({ onDone }: { onDone(): void }) {
  const t = useT();
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 10) return setError(t('team.password.hint'));
    try {
      await changePassword(old, next);
      onDone();
    } catch (x) {
      setError(x instanceof TeamError && x.code === 'wrong' ? t('team.signIn.wrong') : teamErrorText(x, t));
    }
  };
  return (
    <form onSubmit={(e) => void go(e)}>
      <label>
        {t('team.password.old')}
        <input type="password" value={old} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" required />
      </label>
      <label>
        {t('team.password.new')}
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required aria-describedby="new-password-hint" />
      </label>
      <p id="new-password-hint" className="team-hint">
        {t('team.password.hint')}
      </p>
      <p className="team-said" role="alert">
        {error}
      </p>
      <button type="submit" className="team-button main">
        {t('team.password.save')}
      </button>
    </form>
  );
}

function NewPassword() {
  const t = useT();
  return (
    <Gate title={t('team.password.title')}>
      <p className="team-hint">{t('team.password.why')}</p>
      <PasswordForm onDone={() => void showTeam()} />
    </Gate>
  );
}

// ------------------------------------------------------------------ Daftar laporan

function Frame({ tab, children }: { tab: 'home' | 'people'; children: ReactNode }) {
  const t = useT();
  const { me, info } = useTeamStore();
  const [password, setPassword] = useState(false);
  return (
    <>
      <header className="reader-head shrink-0">
        <div className="reader-bar">
          <h1>{info!.title}</h1>
          <div className="reader-tools">
            <LangSelect />
            <Menu
              label={t('team.home.hello', { name: me!.title })}
              align="right"
              triggerClassName="reader-menu"
              trigger={me!.title}
              items={[...(me!.company ? [] : [{ label: t('team.password.change'), onSelect: () => setPassword(true) }]), { label: t('team.signOut'), onSelect: () => void signOut() }]}
            />
          </div>
        </div>
        <nav className="reader-tabs" aria-label={t('nav.views')}>
          <a href="/" aria-current={tab === 'home' ? 'page' : undefined}>
            {t('team.home.title')}
          </a>
          {me!.edits && (
            <a href="/?people" aria-current={tab === 'people' ? 'page' : undefined}>
              {t('team.people.open')}
            </a>
          )}
        </nav>
      </header>
      <main id="main" className="min-h-0 flex-1 overflow-y-auto">
        <div className="team-page">{children}</div>
      </main>
      {password && (
        <Dialog title={t('team.password.change')} onClose={() => setPassword(false)}>
          <div className="team-form">
            <PasswordForm onDone={() => setPassword(false)} />
          </div>
        </Dialog>
      )}
    </>
  );
}

const report = (id: string, more = '') => `/?report=${encodeURIComponent(id)}${more}`;

function Home() {
  const t = useT();
  const lang = useLocale();
  const me = useTeamStore((s) => s.me)!;
  const [reports, setReports] = useState<TeamReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updates, setUpdates] = useState<TeamReport | null>(null);
  const [mail, setMail] = useState<TeamReport | null>(null);
  const load = useCallback(() => {
    team<TeamReport[]>('GET', '/api/reports').then(
      (r) => {
        setReports(r);
        setError(null);
      },
      (e: unknown) => setError(teamErrorText(e, t)),
    );
  }, [t]);
  useEffect(load, [load]);
  // Selama ada data yang sedang diperbarui, daftarnya mengikuti keadaannya.
  const busy = reports?.some((r) => r.running) ?? false;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [busy, load]);

  return (
    <>
      <div className="team-title">
        <h2>{t('team.home.title')}</h2>
        {me.edits && (
          <a className="team-button main" href="/?new">
            {t('team.home.new')}
          </a>
        )}
      </div>
      {error && (
        <p className="team-said" role="alert">
          {error}
        </p>
      )}
      {reports?.length === 0 && <p className="team-empty">{t(me.edits ? 'team.home.emptyEditor' : 'team.home.empty')}</p>}
      <ul className="team-list" data-testid="team-reports">
        {reports?.map((r) => (
          <li key={r.id}>
            <div className="team-report">
              <h3>{r.at ? <a href={report(r.id)}>{r.title}</a> : r.title}</h3>
              <p>
                {r.running ? <span aria-live="polite">{t('team.home.updating')}</span> : <span>{r.at ? t('team.home.data', { date: dateText(r.at, lang) }) : t('team.home.noData')}</span>}
                {r.mail && <span>{t('team.mail.on')}</span>}
                {r.role && <span>{t('team.home.role', { role: r.role })}</span>}
                {me.edits && r.live && <span>{r.live === 1 ? t('team.home.live1') : t('team.home.live', { n: r.live })}</span>}
                {me.edits && !r.running && (r.next || !r.live) && <span>{r.next ? t('team.home.next', { date: dateText(r.next, lang) }) : t('team.home.manual')}</span>}
              </p>
            </div>
            <Health r={r} />
            {(me.edits || me.mail) && (
              <div className="team-acts">
                {me.mail && r.at && (
                  <button type="button" onClick={() => setMail(r)}>
                    {t('team.mail.open')}
                  </button>
                )}
                {me.edits && (
                  <>
                    <button type="button" onClick={() => setUpdates(r)}>
                      {t('team.updates.open')}
                    </button>
                    <a href={report(r.id, '&edit')}>{t('team.home.edit')}</a>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {mail && (
        <Suspense fallback={null}>
          <MailDialog
            report={mail}
            address={me.mail!.address}
            onClose={() => {
              setMail(null);
              load();
            }}
          />
        </Suspense>
      )}
      {updates && (
        <Suspense fallback={null}>
          <Updates
            report={updates}
            onClose={() => {
              setUpdates(null);
              load();
            }}
          />
        </Suspense>
      )}
    </>
  );
}

/** Apakah datanya dapat dipercaya, dalam satu tanda dan satu kalimat pendek. */
function Health({ r }: { r: TeamReport }) {
  const t = useT();
  const bad = r.last && r.last.state !== 'done';
  if (!bad && !r.rules?.all) return <span className="team-health" />;
  const missed = r.rules ? r.rules.all - r.rules.ok : 0;
  const state = bad ? 'stop' : missed ? 'note' : 'ok';
  return (
    <span className="team-health" data-state={state}>
      <StateMark state={state} text={bad ? t(r.last!.state === 'held' ? 'team.home.held' : 'team.home.failed') : missed ? t('team.home.look', { n: missed }) : t('team.home.fine', { n: r.rules!.all })} />
    </span>
  );
}
