import { useUiStore } from '../../app/uiStore';
import { useLangStore, useT } from '../../i18n';
import { projectById } from '../../projects/catalog';
import { Icon } from '../common/Icon';

/** Selama laporan sebuah proyek terbuka: namanya, pertanyaannya, dan jalan kembali ke daftar proyek. */
export function ProjectBar() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const project = projectById(useUiStore((s) => s.project));
  if (!project) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm" data-testid="project-bar">
      <button type="button" className="btn btn-ghost h-7 px-2 text-[13px]" onClick={() => useUiStore.getState().setView('projects')}>
        <Icon name="arrowLeft" size={14} /> {t('projects.back')}
      </button>
      <span className="font-semibold">{project.title}</span>
      <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">{project.question[lang]}</span>
      {project.synthetic && <span className="rounded bg-[var(--warning-soft)] px-1.5 py-0.5 text-xs font-medium text-[var(--warning-text)]">{t('projects.synthetic')}</span>}
      <a className="text-[13px] font-medium text-[var(--accent-text)] underline-offset-2 hover:underline" href={project.site} target="_blank" rel="noreferrer">
        {t('projects.site')}
      </a>
      <a className="text-[13px] font-medium text-[var(--accent-text)] underline-offset-2 hover:underline" href={project.code} target="_blank" rel="noreferrer">
        {t('projects.code')}
      </a>
    </div>
  );
}
