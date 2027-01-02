import { useEffect, useMemo, useRef, useState } from 'react';
import { loadSample } from '../../app/actions';
import { assistantStatus, type AssistantAvailability } from '../../app/assistant';
import { composeDashboard, loadStarter, useComposerStore } from '../../app/composer';
import { openProject } from '../../app/projects';
import { setTeamDialog, useTeamStore } from '../../app/team';
import { useUiStore, type View } from '../../app/uiStore';
import { starterImageUrl, STARTER_LIST } from '../../composer/starters/list';
import { useLangStore, useT, type MessageKey } from '../../i18n';
import { useModelStore } from '../../model/store';
import { projectImageUrl, PROJECTS } from '../../projects/catalog';
import { savedEngine, saveEngine, type Engine } from '../assistant/engine';
import { engineAvailable, EngineSelect } from '../assistant/EnginePicker';
import { Icon, type IconName } from '../common/Icon';

/** Beranda: tulis dashboard yang diinginkan, pilih datanya, dan halamannya jadi. Di bawahnya jalan masuk lain. */
export function HomeView() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const openTables = useModelStore((s) => s.tables.filter((x) => !x.dateTable).length);
  const own = openTables > 0;
  const busy = useComposerStore((s) => s.step !== null);
  const [data, setData] = useState<string | null>(null);
  const chosen = data ?? (own ? 'open' : STARTER_LIST[0]!.id);
  const starter = STARTER_LIST.find((s) => s.id === chosen);
  const [text, setText] = useState('');
  // Berkas yang baru dibuka langsung menjadi datanya, tanpa perlu dipilih lagi.
  const before = useRef(openTables);
  useEffect(() => {
    if (openTables > before.current) setData('open');
    before.current = openTables;
  }, [openTables]);
  const [engine, setEngine] = useState<Engine>(() => savedEngine() ?? 'builtin');
  const [availability, setAvailability] = useState<AssistantAvailability | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    void assistantStatus(ctrl.signal).then((a) => {
      if (ctrl.signal.aborted) return;
      setAvailability(a);
      setEngine((e) => (engineAvailable(a, e) ? e : 'builtin'));
    });
    return () => ctrl.abort();
  }, []);
  const choices = availability && (availability.providers.length > 0 || availability.ownKey);
  const examples = useMemo(() => (starter ? starter.prompts.map((p) => p[lang]) : [t('home.ownTry1'), t('home.ownTry2'), t('home.ownTry3')]), [starter, lang, t]);
  const build = (prompt: string) => {
    const wish = prompt.trim();
    if (!wish || busy) return;
    if (engine === 'builtin') return void composeDashboard(wish, starter ? { starter: starter.id } : {});
    // Model bahasa menerima nama tabel dan kolom, jadi izinnya diperiksa dulu di panel sebelum apa pun dikirim.
    void (starter ? loadStarter(starter.id) : Promise.resolve(true)).then((ready) => {
      if (ready) useUiStore.setState({ view: 'report', assistantOpen: true, assistantDraft: wish });
    });
  };
  const choice = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={chosen === id}
      onClick={() => setData(id)}
      className={`h-8 rounded-full border px-3 text-[13px] font-medium ${chosen === id ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]' : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--hover)]'}`}
      data-testid={`home-data-${id}`}
    >
      {label}
    </button>
  );

  return (
    <div className="h-full overflow-y-auto bg-[var(--surface)]" data-testid="home-view">
      <div className="mx-auto max-w-[1240px] px-6 pt-9 pb-16">
        <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,11fr)_minmax(0,10fr)]">
          <section aria-labelledby="home-title">
            <h1 id="home-title" className="text-[34px] leading-[1.12] font-bold tracking-tight text-balance">
              {t('home.title')}
            </h1>
            <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-[var(--text-secondary)]">{t('home.intro')}</p>

            <div className="mt-6 rounded-xl border-2 border-[var(--accent)] bg-[var(--surface)] p-3 focus-within:ring-4 focus-within:ring-[var(--accent)]/20">
              <label htmlFor="home-prompt" className="sr-only">
                {t('home.promptLabel')}
              </label>
              <textarea
                id="home-prompt"
                rows={3}
                maxLength={2000}
                className="block w-full resize-none bg-transparent px-1 text-[17px] leading-relaxed outline-none placeholder:text-[var(--text-muted)]"
                placeholder={examples[0]}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  build(text || examples[0]!);
                }}
                data-testid="home-prompt"
              />
              <div className="mt-2 flex items-center justify-between gap-3">
                {choices ? (
                  <label className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                    <span className="shrink-0">{t('home.by')}</span>
                    <EngineSelect
                      id="home-engine"
                      className="max-w-[17rem] text-[13px]"
                      value={engine}
                      availability={availability}
                      onChange={(next) => {
                        setEngine(next);
                        saveEngine(next);
                      }}
                    />
                  </label>
                ) : (
                  <span className="text-[13px] text-[var(--text-muted)]">{t('home.any')}</span>
                )}
                <button type="button" className="btn btn-primary h-10 px-5 text-[15px]" disabled={busy} onClick={() => build(text || examples[0]!)} data-testid="home-build">
                  {t('home.build')}
                </button>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('home.data')}>
              <span className="mr-1 text-[13px] font-medium">{t('home.data')}</span>
              {own && choice('open', t('home.openData', { n: openTables }))}
              {STARTER_LIST.map((s) => choice(s.id, s.name[lang]))}
              <button type="button" className="h-8 rounded-full border border-dashed border-[var(--border-strong)] px-3 text-[13px] font-medium text-[var(--accent-text)] hover:bg-[var(--hover)]" onClick={pickFile} data-testid="home-own-file">
                <Icon name="upload" size={13} className="mr-1 inline" />
                {t('home.ownFile')}
              </button>
            </div>
            <p className="mt-2 max-w-[70ch] text-[13px] text-[var(--text-muted)]">{starter ? `${starter.about[lang]} ${t('home.madeUp')}` : t('home.ownAbout')}</p>

            <h2 className="mt-5 text-[13px] font-semibold">{t('home.try')}</h2>
            <ul className="mt-1">
              {examples.map((e, i) => (
                <li key={e}>
                  <button type="button" className="group flex w-full items-baseline gap-2 rounded-md px-1 py-1.5 text-left text-[14px] leading-snug text-[var(--text-secondary)] hover:bg-[var(--hover)] hover:text-[var(--text-primary)]" onClick={() => { setText(e); build(e); }} disabled={busy} data-testid={`home-example-${i}`}>
                    <Icon name="play" size={12} className="shrink-0 translate-y-0.5 text-[var(--accent-text)]" />
                    <span>{e}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <Preview key={chosen} id={starter?.id ?? null} name={starter?.name[lang] ?? ''} onOpen={() => starter && build(examples[0]!)} />
        </div>

        <OtherWays />
        <ProjectStrip />
        <Places />
      </div>
    </div>
  );
}

const pickFile = () => document.querySelector<HTMLInputElement>('[data-testid="import-input"]')?.click();

/** Dashboard yang dibuat prompt pertama data contohnya, sebagai gambar: memperlihatkan hasilnya sebelum dicoba. */
function Preview({ id, name, onOpen }: { id: string | null; name: string; onOpen(): void }) {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  if (!id)
    return (
      <div className="rounded-xl bg-[var(--canvas)] p-6 text-[14px] leading-relaxed text-[var(--text-secondary)]">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">{t('home.howTitle')}</h2>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5">
          {(['home.how1', 'home.how2', 'home.how3', 'home.how4'] as const).map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ol>
      </div>
    );
  return (
    <figure>
      <button type="button" onClick={onOpen} className="block w-full overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--canvas)] hover:border-[var(--accent)]" aria-label={t('home.previewOpen', { name })}>
        <img src={starterImageUrl(id, lang)} alt={t('home.previewAlt', { name })} width={1200} height={960} className="block aspect-[5/4] w-full object-cover object-top" />
      </button>
      <figcaption className="mt-2 text-[13px] text-[var(--text-muted)]">{t('home.previewCaption')}</figcaption>
    </figure>
  );
}

function OtherWays() {
  const t = useT();
  const onServer = useTeamStore((s) => s.me !== null);
  const ways: Array<{ icon: IconName; label: MessageKey; run(): void; testId?: string }> = [
    { icon: 'upload', label: 'empty.import', run: pickFile },
    ...(onServer ? [{ icon: 'table' as const, label: 'team.db.menu' as const, run: () => setTeamDialog('database'), testId: 'empty-database' }] : []),
    { icon: 'wand', label: 'empty.template', run: () => useUiStore.getState().setTemplateOpen(true), testId: 'open-templates' },
    { icon: 'folder', label: 'empty.open', run: () => document.querySelector<HTMLInputElement>('[data-testid="open-report-input"]')?.click() },
    { icon: 'report', label: 'empty.sample', run: () => void loadSample(), testId: 'open-sample' },
  ];
  return (
    <section className="mt-10 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-6">
      <h2 className="mr-2 text-[15px] font-semibold">{t('home.other')}</h2>
      {ways.map((w) => (
        <button key={w.label} type="button" className="btn" onClick={w.run} data-testid={w.testId}>
          <Icon name={w.icon} size={15} /> {t(w.label)}
        </button>
      ))}
    </section>
  );
}

function ProjectStrip() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  return (
    <section className="mt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[20px] font-bold tracking-tight">{t('home.projects')}</h2>
        <button type="button" className="shrink-0 text-[14px] font-medium text-[var(--accent-text)] underline-offset-2 hover:underline" onClick={() => useUiStore.getState().setView('projects')}>
          {t('home.allProjects', { n: PROJECTS.length })}
        </button>
      </div>
      <ul className="mt-4 grid gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
        {PROJECTS.slice(0, 4).map((p) => (
          <li key={p.id}>
            <button type="button" className="group block w-full text-left" onClick={() => void openProject(p.id)}>
              <img src={projectImageUrl(p.id)} alt="" width={1200} height={750} loading="lazy" className="block aspect-[16/10] w-full rounded-lg border border-[var(--border-strong)] object-cover object-top group-hover:border-[var(--accent)]" />
              <span className="mt-2 block text-[15px] font-semibold group-hover:text-[var(--accent-text)]">{p.title}</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-[var(--text-secondary)]">{p.question[lang]}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const PLACES: Array<{ view: View; icon: IconName }> = [
  { view: 'studio', icon: 'studio' },
  { view: 'warehouse', icon: 'warehouse' },
  { view: 'govern', icon: 'shield' },
  { view: 'lab', icon: 'code' },
];

function Places() {
  const t = useT();
  return (
    <section className="mt-10 border-t border-[var(--border)] pt-6">
      <h2 className="text-[20px] font-bold tracking-tight">{t('home.places')}</h2>
      <dl className="mt-3 grid gap-x-10 gap-y-4 md:grid-cols-2">
        {PLACES.map((p) => (
          <div key={p.view} className="flex gap-3">
            <Icon name={p.icon} size={20} className="mt-0.5 shrink-0 text-[var(--accent-text)]" />
            <div>
              <dt>
                <button type="button" className="text-[15px] font-semibold text-[var(--accent-text)] underline-offset-2 hover:underline" onClick={() => useUiStore.getState().setView(p.view)}>
                  {t(`nav.${p.view}` as MessageKey)}
                </button>
              </dt>
              <dd className="mt-0.5 text-[14px] leading-snug text-[var(--text-secondary)]">{t(`home.place.${p.view}` as MessageKey)}</dd>
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}
