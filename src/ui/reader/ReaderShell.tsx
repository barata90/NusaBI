import { useEffect, useRef, useState } from 'react';
import { editPublication, loadPublication, usePublishStore } from '../../app/publish';
import { subscribeEngineStatus, getEngineStatus } from '../../engine/duckdb';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { useActivePage, useReportStore } from '../../report/store';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { VisualFrame } from '../report/VisualFrame';
import { ExplainPanel } from './ExplainPanel';
import { phoneHeight, phoneSpan, ROW } from './phone';

const PHONE = 760;

/** Laporan terbitan: kepala ringkas, halaman sebagai tab, dan visual tanpa bingkai kartu. */
export function ReaderShell() {
  const t = useT();
  const { publication, status, error } = usePublishStore();
  const pages = useReportStore((s) => s.pages);
  const setPage = useReportStore((s) => s.setActivePage);
  const page = useActivePage();
  const filter = useReportStore((s) => s.crossFilters[page.id] ?? null);
  const clear = useReportStore((s) => s.setCrossFilter);
  const main = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState(false);
  const [engine, setEngine] = useState(getEngineStatus());

  useEffect(() => subscribeEngineStatus(setEngine), []);
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPhone(el.clientWidth < PHONE));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Alamat #nama-halaman membuka halaman itu langsung, dan tab yang dipilih tercatat di alamat.
  useEffect(() => {
    if (status !== 'ready') return;
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      if (useReportStore.getState().pages.some((p) => p.id === id)) setPage(id);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [status, setPage]);

  const smallest = useModelStore((s) => Math.max(0, ...s.measures.map((m) => m.smallest?.min ?? 0)));
  const visuals = [...page.visuals].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  const what = filter?.tuples.map((tp) => tp.map((v) => String(v ?? '')).join(', ')).join('; ');

  return (
    <div className="reader flex h-full flex-col">
      <header className="reader-head shrink-0">
        <div className="reader-bar">
          <h1>{publication?.title}</h1>
          <div className="reader-tools">
            {smallest > 0 && <span className="reader-privacy">{t('reader.privacy', { n: smallest })}</span>}
            {status === 'ready' && (
              <button type="button" onClick={editPublication}>
                {t('reader.edit')}
              </button>
            )}
            {publication?.home && <a href={publication.home.href}>{publication.home.label}</a>}
          </div>
        </div>
        {status === 'ready' && (
          <div role="tablist" aria-label={t('reader.pages')} className="reader-tabs">
            {pages.map((p) => (
              <button
                key={p.id}
                role="tab"
                type="button"
                aria-selected={p.id === page.id}
                onClick={() => {
                  setPage(p.id);
                  history.replaceState(null, '', `#${encodeURIComponent(p.id)}`);
                  main.current?.scrollTo({ top: 0 });
                }}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
      </header>
      <main id="main" ref={main} className="relative min-h-0 flex-1 overflow-y-auto">
        {(status === 'loading' || status === 'error') && (
          <div className="reader-wait" role="status">
            {status === 'error' ? (
              <>
                <p>
                  <b>{t('reader.failed')}</b> {error}
                </p>
                <button type="button" onClick={() => void loadPublication()}>
                  {t('reader.retry')}
                </button>
              </>
            ) : (
              <>
                <p>
                  <b>{t('reader.loading')}</b>
                </p>
                <progress max={1} value={engine.state === 'loading' ? engine.progress : engine.state === 'ready' ? 1 : undefined} />
                <p>{t('reader.engine')}</p>
              </>
            )}
          </div>
        )}
        {status === 'ready' && (
          <div className={phone ? 'reader-column' : 'reader-grid'} style={phone ? undefined : { gridAutoRows: ROW }} data-page={page.id}>
            {visuals.map((v, i) => (
              <div key={v.id} style={phone ? { height: phoneHeight(v), gridColumn: `span ${phoneSpan(visuals, i)}` } : { gridColumn: `${v.layout.x + 1} / span ${v.layout.w}`, gridRow: `${v.layout.y + 1} / span ${v.layout.h}` }}>
                <ErrorBoundary scope="visual" label={v.title} resetKeys={[v]}>
                  <VisualFrame visual={v} pageId={page.id} selected={false} />
                </ErrorBoundary>
              </div>
            ))}
          </div>
        )}
        {filter && (
          <ErrorBoundary scope="visual" label={what} resetKeys={[filter]}>
            <ExplainPanel page={page} filter={filter} onClear={() => clear(page.id, null)} />
          </ErrorBoundary>
        )}
      </main>
    </div>
  );
}
