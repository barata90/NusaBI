import { useMemo, useState } from 'react';
import { openProject } from '../../app/projects';
import { useLangStore, useLocale, useT } from '../../i18n';
import { PROJECT_SKILLS, projectFacts, projectImageUrl, PROJECTS, type Project, type ProjectSkill } from '../../projects/catalog';
import { Icon } from '../common/Icon';

/** Menu Proyek: semua proyek portofolio yang memakai NusaBI, masing-masing terbuka langsung di dalam aplikasi. */
export function ProjectsView() {
  const t = useT();
  const [skill, setSkill] = useState<ProjectSkill | null>(null);
  const used = useMemo(() => PROJECT_SKILLS.filter((s) => PROJECTS.some((p) => p.skills.includes(s))), []);
  const shown = skill ? PROJECTS.filter((p) => p.skills.includes(skill)) : PROJECTS;
  const [first, ...rest] = shown;
  return (
    <div className="h-full overflow-y-auto bg-[var(--surface)]" data-testid="projects-view">
      <div className="mx-auto max-w-[1180px] px-6 pt-8 pb-16">
        <h1 className="text-[28px] leading-tight font-bold tracking-tight text-balance">{t('projects.title')}</h1>
        <p className="mt-2 max-w-[68ch] text-[15px] leading-relaxed text-[var(--text-secondary)]">{t('projects.intro')}</p>
        <div className="mt-5 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('projects.filter')}>
          <FilterButton on={skill === null} onClick={() => setSkill(null)}>
            {t('projects.all')}
          </FilterButton>
          {used.map((s) => (
            <FilterButton key={s} on={skill === s} onClick={() => setSkill(s)}>
              {t(`skill.${s}`)}
            </FilterButton>
          ))}
        </div>
        {!first && <p className="mt-8 text-[var(--text-muted)]">{t('projects.none')}</p>}
        {first && <Entry key={first.id} project={first} wide />}
        <div className="grid gap-x-10 md:grid-cols-2">
          {rest.map((p) => (
            <Entry key={p.id} project={p} />
          ))}
        </div>
      </div>
    </div>
  );
}

function FilterButton({ on, onClick, children }: { on: boolean; onClick(): void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`h-8 rounded-full border px-3 text-[13px] font-medium ${on ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]' : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--hover)]'}`}
    >
      {children}
    </button>
  );
}

function Entry({ project: p, wide = false }: { project: Project; wide?: boolean }) {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const locale = useLocale();
  const facts = projectFacts(p.id);
  const n = (v: number) => v.toLocaleString(locale);
  const image = (
    <button
      type="button"
      onClick={() => void openProject(p.id)}
      tabIndex={-1}
      aria-hidden="true"
      className="block w-full overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--canvas)] transition-[border-color] hover:border-[var(--accent)]"
    >
      <img src={projectImageUrl(p.id)} alt="" width={1200} height={750} loading="lazy" className="block aspect-[16/10] w-full object-cover object-top" />
    </button>
  );
  return (
    <article className={`border-t border-[var(--border)] py-8 ${wide ? 'mt-6 grid items-start gap-8 md:grid-cols-[3fr_2fr]' : ''}`} data-testid={`project-${p.id}`}>
      {image}
      <div className={wide ? '' : 'mt-4'}>
        <h2 className={`font-bold tracking-tight ${wide ? 'text-2xl' : 'text-lg'}`}>{p.title}</h2>
        <p className={`mt-1 leading-snug font-medium text-balance ${wide ? 'text-lg' : 'text-[15px]'}`}>{p.question[lang]}</p>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{p.data[lang]}</p>
        <p className="mt-2 text-[13px] text-[var(--text-muted)] tabular-nums">
          <span className={`mr-2 rounded px-1.5 py-0.5 font-medium ${p.synthetic ? 'bg-[var(--warning-soft)] text-[var(--warning-text)]' : 'bg-[var(--success-soft)] text-[var(--success-text)]'}`}>{t(p.synthetic ? 'projects.synthetic' : 'projects.real')}</span>
          {t('projects.facts', { tables: n(facts.tables), rows: n(facts.rows), measures: n(facts.measures), visuals: n(facts.visuals) })}
        </p>
        <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px]" aria-label={t('projects.pages', { n: facts.pages.length })}>
          {facts.pages.map((name, i) => (
            <li key={name}>
              <button type="button" className="rounded py-0.5 text-[var(--accent-text)] underline-offset-2 hover:underline" aria-label={t('projects.openPage', { page: name })} onClick={() => void openProject(p.id, i)}>
                {name}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={() => void openProject(p.id)} data-testid={`open-project-${p.id}`}>
            <Icon name="report" size={15} /> {t('projects.open')}
          </button>
          <a className="btn" href={p.site} target="_blank" rel="noreferrer">
            {t('projects.site')}
          </a>
          <a className="btn" href={p.code} target="_blank" rel="noreferrer">
            <Icon name="code" size={15} /> {t('projects.code')}
          </a>
        </div>
      </div>
    </article>
  );
}
