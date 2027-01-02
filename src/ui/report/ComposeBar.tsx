import { useState } from 'react';
import { useComposerStore } from '../../app/composer';
import { useUiStore } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { useReportStore } from '../../report/store';
import { saveEngine } from '../assistant/engine';
import { Icon } from '../common/Icon';

/** Sesudah dashboard dibuat dari prompt: apa yang dibuat, dan jalan untuk mengubahnya dengan kalimat. */
export function ComposeBar() {
  const t = useT();
  const locale = useLocale();
  const last = useComposerStore((s) => s.last);
  const pages = useReportStore((s) => s.pages);
  const measures = useModelStore((s) => s.measures);
  const [open, setOpen] = useState(false);
  if (!last?.pages.some((p) => pages.some((x) => x.id === p.id))) return null;
  const links = last.notes.filter((n) => n.kind === 'link');
  const rest = last.notes.filter((n) => n.kind !== 'link');
  const made = measures.filter((m) => last.measureIds.includes(m.id));
  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] text-sm" data-testid="compose-bar">
      <div className="flex items-center gap-2 px-4 py-1.5">
        <span className="shrink-0 font-semibold">{t('made.title')}</span>
        <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)] tabular-nums">
          {t('made.facts', { visuals: last.pages.reduce((n, p) => n + p.visuals, 0), measures: last.measures, links: last.relationships, seconds: (last.ms / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}
        </span>
        <button type="button" className="btn h-7 shrink-0 px-2 text-[13px]" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="compose-how">
          {t('made.how')} <Icon name="chevronDown" size={13} className={open ? 'rotate-180' : ''} />
        </button>
        <button
          type="button"
          className="btn btn-primary h-7 shrink-0 px-2 text-[13px]"
          onClick={() => {
            saveEngine('builtin');
            useUiStore.getState().setAssistantOpen(true);
          }}
          data-testid="compose-change"
        >
          <Icon name="vInsight" size={14} /> {t('made.change')}
        </button>
        <button type="button" className="icon-btn" aria-label={t('made.close')} title={t('made.close')} onClick={() => useComposerStore.setState({ last: null })}>
          <Icon name="x" size={15} />
        </button>
      </div>
      {open && (
        <div className="grid max-h-[38vh] gap-x-10 gap-y-4 overflow-y-auto border-t border-[var(--border)] px-4 py-3 text-[13px] leading-relaxed md:grid-cols-3" data-testid="compose-notes">
          <NoteList title={t('made.notes')} items={[`“${last.prompt}”`, ...rest.map((n) => n.text)]} />
          {links.length > 0 && <NoteList title={t('made.links')} items={links.map((n) => n.text)} />}
          {made.length > 0 && (
            <section>
              <h3 className="font-semibold">{t('made.measures')}</h3>
              <dl className="mt-1 space-y-1.5">
                {made.map((m) => (
                  <div key={m.id}>
                    <dt className="font-medium">{m.name}</dt>
                    <dd>
                      <code className="text-xs break-words text-[var(--text-secondary)]">{m.expression}</code>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function NoteList({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </section>
  );
}
