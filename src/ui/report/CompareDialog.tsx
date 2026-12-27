import { download } from '../../app/actions';
import { useUiStore, type Comparison } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import { changesMarkdown, type VersionArea, type VersionChange } from '../../report/compare';
import { Dialog } from '../common/Dialog';

const ORDER: VersionArea[] = ['page', 'visual', 'measure', 'table', 'relation', 'filter', 'rule', 'role'];

/** Yang berubah sejak versi lain, dikelompokkan menurut bagian laporan. */
export function CompareDialog({ comparison }: { comparison: Comparison }) {
  const t = useT();
  const locale = useLocale();
  const close = () => useUiStore.getState().setComparison(null);
  const { changes, name } = comparison;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(comparison.savedAt));
  const head = t(changes.length ? 'cmpv.head' : 'cmpv.same', { n: changes.length, name, date });
  return (
    <Dialog
      title={t('cmpv.title')}
      onClose={close}
      wide
      footer={
        changes.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => download(new Blob([changesMarkdown(changes, head, t)], { type: 'text/markdown;charset=utf-8' }), 'changes.md')}>
            {t('cmpv.download')}
          </button>
        )
      }
    >
      <p className="gov-lead" data-testid="compare-head">
        {head}
      </p>
      {ORDER.map((area) => {
        const list = changes.filter((c) => c.area === area);
        return list.length ? (
          <section key={area} className="mt-5">
            <h3 className="mb-1 text-base font-semibold">{t(`cmpv.area.${area}`)}</h3>
            <ul>{list.map((c, i) => <Change key={i} change={c} />)}</ul>
          </section>
        ) : null;
      })}
    </Dialog>
  );
}

const TONE = { added: 'bg-[var(--success-soft)] text-[var(--success-text)]', removed: 'bg-[var(--danger-soft)] text-[var(--danger)]', changed: 'bg-[var(--warning-soft)] text-[var(--warning-text)]' };

function Change({ change: c }: { change: VersionChange }) {
  const t = useT();
  return (
    <li className="border-t border-[var(--border)] py-2.5" data-testid="version-change">
      <p>
        <span className={`mr-2 inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${TONE[c.kind]}`}>{t(`cmpv.${c.kind}`)}</span>
        <b className="font-semibold">{c.name}</b>
        {c.page && <span className="text-[var(--text-muted)]"> ({c.page})</span>}
      </p>
      {c.details.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-[minmax(110px,170px)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {c.details.map((d, i) => (
            <div key={i} className="contents">
              <dt className="text-[var(--text-secondary)]">{d.what}</dt>
              <dd className="min-w-0 break-words whitespace-pre-wrap">
                {d.from !== undefined && <del className="text-[var(--text-muted)]">{d.from || t('cmpv.empty')}</del>}
                {d.from !== undefined && d.to !== undefined && ' '}
                {d.to !== undefined && <ins className="font-medium no-underline">{d.to || t('cmpv.empty')}</ins>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}
