import { Suspense, useEffect, useRef, useState } from 'react';
import { editPublication, usePublishStore } from '../../app/publish';
import { subscribeEngineStatus, getEngineStatus } from '../../engine/duckdb';
import { closeComments, commentsOn, loadComments, openComments, useCommentStore } from '../../app/comments';
import { part } from '../../app/part';
import { useTeamStore } from '../../app/team';
import { useUiStore } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { useActivePage, useReportStore } from '../../report/store';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { later } from '../common/later';
import { Menu } from '../common/Menu';
import { Overlays } from '../common/Overlays';
import { loadVisuals, VisualFrame } from '../report/VisualFrame';
import { asTouch, clickHint, EXAMPLE_ORDER } from './clickHint';
import { phoneHeight, phoneSpan, ROW } from './phone';
import { noteTap } from './tapped';

// Penjelasan dimuat sesudah laporan tampil, karena memuat pustaka uji statistik.
const ExplainPanel = later(() => import('./ExplainPanel').then((m) => ({ default: m.ExplainPanel })));

const Tour = later(() => import('./Tour').then((m) => ({ default: m.Tour })));
const Comments = later(() => import('./Comments').then((m) => ({ default: m.Comments })));
const AboutData = later(() => import('./AboutData').then((m) => ({ default: m.AboutData })));

const PHONE = 900;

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
  const [phone, setPhone] = useState(() => window.innerWidth < PHONE);
  // ?about membuka keterangan data langsung.
  const [about, setAbout] = useState(() => new URLSearchParams(location.search).has('about'));
  const touring = useUiStore((s) => s.touring);
  const setTouring = useUiStore((s) => s.setTouring);
  const [engine, setEngine] = useState(getEngineStatus());
  const locale = useLocale();
  const reading = useTeamStore((s) => s.reading);
  const onServer = useTeamStore((s) => s.info !== null);
  const mayEdit = useTeamStore((s) => s.me?.edits ?? false);
  // Komentar hanya ada bila laporannya dibaca lewat server.
  const said = useTeamStore((s) => s.comments);
  const { list: comments, open: commenting } = useCommentStore();
  const id = reading?.id;
  useEffect(() => {
    if (id && said !== null) void loadComments(id);
  }, [id, said]);

  useEffect(() => subscribeEngineStatus(setEngine), []);
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPhone(el.clientWidth < PHONE));
    ro.observe(el);
    return () => ro.disconnect();
  }, [status]);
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

  // Begitu halaman pertama tampil, kode untuk penjelasannya, panduannya, dan grafik di halaman lain diambil lebih dulu. Klik dan
  // tab berikutnya tidak menunggu jaringan, dan tetap bekerja bila sambungannya terputus.
  useEffect(() => {
    if (status !== 'ready') return;
    const timer = setTimeout(() => {
      const types = useReportStore.getState().pages.flatMap((p) => p.visuals.map((v) => v.type));
      void Promise.allSettled([ExplainPanel.load(), import('./example'), loadVisuals(types), Tour.load(), AboutData.load()]);
    }, 1200);
    return () => clearTimeout(timer);
  }, [status]);

  const smallest = useModelStore((s) => Math.max(0, ...s.measures.map((m) => m.smallest?.min ?? 0)));
  const visuals = [...page.visuals].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  const what = filter?.tuples.map((tp) => tp.map((v) => String(v ?? '')).join(', ')).join('; ');
  const saidHere = commentsOn(comments, page.id, pages);


  // Di layar lebar kepala laporan tetap di atas. Di ponsel hanya tab halamannya yang tetap; judul dan tombolnya ikut tergulir, sehingga
  // hampir seluruh layarnya dipakai grafiknya.
  const bar = (
    <div className="reader-bar">
      <h1>{publication?.title}</h1>
      {reading && status === 'ready' && (
        <p className="reader-data" data-testid="reader-data">
          <span>{t('team.home.data', { date: new Date(reading.at).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' }) })}</span>
          {reading.live && <span>{reading.live === 1 ? t('team.home.live1') : t('team.home.live', { n: reading.live })}</span>}
          {reading.role && <span>{t('team.home.role', { role: reading.role })}</span>}
        </p>
      )}
      <div className="reader-tools">
        {status === 'ready' && (
          <button type="button" className="reader-walk" onClick={() => setTouring(!touring)} aria-pressed={touring} data-testid="tour-start">
            {t('tour.start')}
          </button>
        )}
        {status === 'ready' && smallest > 0 && <span className="reader-privacy">{t('reader.privacy', { n: smallest })}</span>}
        {status === 'ready' && (
          <Menu
            label={t('out.menu')}
            align="right"
            triggerClassName="reader-menu"
            trigger={t('out.menu')}
            items={[
              ...(['pptx', 'xlsx'] as const).flatMap((k) => (['page', 'all'] as const).map((s) => ({ label: t(`out.${k}${s === 'page' ? 'Page' : 'All'}`), onSelect: () => void part(() => import('../../app/office')).then((m) => m?.exportOffice(k, s)) }))),
              { label: t('out.powerbi'), onSelect: () => void part(() => import('../../app/office')).then((m) => m?.exportPowerBi()) },
              { label: t('out.summary'), onSelect: () => void part(() => import('../../app/office')).then((m) => m?.copySummary()) },
            ]}
          />
        )}
        {status === 'ready' && reading && (
          <button type="button" onClick={() => (commenting ? closeComments() : openComments())} aria-expanded={commenting} data-testid="comments-open">
            {saidHere.length ? t('comment.openSome', { n: saidHere.length }) : t('comment.open')}
          </button>
        )}
        {status === 'ready' && (
          <button type="button" onClick={() => setAbout(true)} data-testid="about-data">
            {t('about.open')}
          </button>
        )}
        {status === 'ready' && (!reading || mayEdit) && (
          <button type="button" className="reader-edit" onClick={editPublication}>
            {t('reader.edit')}
          </button>
        )}
        {publication?.home && status !== 'loading' && <a href={publication.home.href}>{publication.home.label}</a>}
      </div>
    </div>
  );
  const tabs = status === 'ready' && (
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
            // Halaman berikutnya dibuka dari atas; di ponsel tepat di bawah tabnya bila kepalanya sudah tergulir.
            const el = main.current;
            el?.scrollTo({ top: phone ? Math.min(el.scrollTop, el.querySelector<HTMLElement>('.reader-head')?.offsetHeight ?? 0) : 0 });
          }}
        >
          {p.name}
        </button>
      ))}
    </div>
  );

  return (
    <div className="reader flex h-full flex-col">
      {!phone && (
        <header className="reader-head shrink-0">
          {bar}
          {tabs}
        </header>
      )}
      {/* Kunci berbeda saat siap: isinya muncul di tempatnya, tidak bergeser ketika tab halaman tampil di atasnya. */}
      <div key={status === 'ready' ? 'ready' : 'wait'} className="flex min-h-0 flex-1">
      <main id="main" ref={main} className="relative min-w-0 flex-1 overflow-y-auto" onPointerDownCapture={noteTap}>
        {phone && (
          <>
            <header className="reader-head">{bar}</header>
            {tabs && <div className="reader-head reader-head-tabs">{tabs}</div>}
          </>
        )}
        {(status === 'loading' || status === 'error') && (
          <div className="reader-wait" role="status">
            {status === 'error' ? (
              <>
                <p>
                  <b>{t('reader.failed')}</b> {error}
                </p>
                {/* Seluruh halamannya dimuat ulang: hosting yang sedang memeriksa pengunjungnya hanya dapat menyelesaikannya lewat halaman. */}
                <button type="button" onClick={() => location.reload()}>
                  {t('reader.retry')}
                </button>
              </>
            ) : (
              <>
                <p>
                  <b>{t('reader.loading')}</b>
                </p>
                {!onServer && (
                  <>
                    <progress aria-label={t('reader.loading')} max={1} value={engine.state === 'loading' ? engine.progress : engine.state === 'ready' ? 1 : undefined} />
                    <p>{t('reader.engine')}</p>
                  </>
                )}
              </>
            )}
          </div>
        )}
        {status === 'ready' && (
          <div className={phone ? 'reader-column' : 'reader-grid'} style={phone ? undefined : { gridAutoRows: ROW }} data-page={page.id}>
            {visuals.map((v, i) => (
              <div key={v.id} style={phone ? { height: phoneHeight(v), gridColumn: `span ${phoneSpan(visuals, i)}` } : { gridColumn: `${v.layout.x + 1} / span ${v.layout.w}`, gridRow: `${v.layout.y + 1} / span ${v.layout.h}` }}>
                <ErrorBoundary scope="visual" label={v.title} resetKeys={[v]}>
                  <VisualFrame visual={v} pageId={page.id} selected={false} phone={phone} comments={saidHere.filter((c) => c.visual === v.id).length} />
                </ErrorBoundary>
              </div>
            ))}
          </div>
        )}
        {status === 'ready' && !filter && !touring && visuals.some((v) => clickHint(v) !== null && v.type !== 'parameter') && <Invite key={page.id} />}
        {about && status === 'ready' && (
          <Suspense fallback={null}>
            <AboutData onClose={() => setAbout(false)} />
          </Suspense>
        )}
        {status === 'ready' && touring && (
          <Suspense fallback={null}>
            <Tour />
          </Suspense>
        )}
        {filter && !touring && (
          <ErrorBoundary scope="visual" label={what} resetKeys={[filter]}>
            <Suspense fallback={null}>
              <ExplainPanel page={page} filter={filter} onClear={() => clear(page.id, null)} />
            </Suspense>
          </ErrorBoundary>
        )}
      </main>
      {status === 'ready' && reading && commenting && (
        <Suspense fallback={null}>
          <Comments page={page} here={saidHere} seen={what ?? null} />
        </Suspense>
      )}
      </div>
      <Overlays />
    </div>
  );
}

/**
 * Ajakan mengeklik, di tempat penjelasan akan muncul. Tombol contohnya benar-benar mengeklik sebuah titik,
 * sehingga pembaca melihat apa yang terjadi: halaman tersaring dan penjelasannya ditulis.
 */
function Invite() {
  const t = useT();
  const show = () => {
    const frames = [...document.querySelectorAll<HTMLElement>('.reader [data-visual-id]')];
    for (const type of EXAMPLE_ORDER) {
      const frame = frames.find((f) => f.dataset.testid === `visual-${type}` && f.dataset.status === 'ready');
      if (!frame) continue;
      // Grafik yang tinggi ditampilkan dari atas: di situlah nilai terbesarnya, dan penjelasannya menutupi bagian bawah layar.
      const tall = frame.offsetHeight + 250 > (document.getElementById('main')?.clientHeight ?? window.innerHeight);
      frame.scrollIntoView({ block: tall ? 'start' : 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      window.dispatchEvent(new CustomEvent('nusabi:example', { detail: frame.dataset.visualId }));
      return;
    }
  };
  return (
    <aside className="reader-invite" data-testid="invite">
      <span className="click-ring" aria-hidden="true" />
      <p>{asTouch(t('auto.invite'))}</p>
      <button type="button" onClick={show}>
        {t('auto.show')}
      </button>
    </aside>
  );
}
