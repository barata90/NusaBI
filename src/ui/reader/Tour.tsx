import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRoleStore } from '../../app/role';
import { useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { collectPage } from '../../output/collect';
import { tourSteps, type TourStep } from '../../output/tour';
import { useScenarioStore } from '../../report/scenario';
import { useActivePage, useReportStore } from '../../report/store';
import { AutoBadge } from '../../visuals/AutoBadge';
import { useChartEnv } from '../../visuals/chartEnv';

/**
 * Panduan halaman: menunjuk visual satu per satu dan mengatakan artinya dalam satu kalimat. Kalimatnya dihitung dari angka
 * yang tampil, jadi ikut berubah bila pembaca mengeklik sebuah batang di tengah panduan. Panah kanan dan kiri berpindah
 * langkah, Escape menutup.
 */
export function Tour() {
  const t = useT();
  const env = useChartEnv();
  const page = useActivePage();
  const pages = useReportStore((s) => s.pages);
  const setPage = useReportStore((s) => s.setActivePage);
  const filter = useReportStore((s) => s.crossFilters[page.id] ?? null);
  const clear = useReportStore((s) => s.setCrossFilter);
  const close = useUiStore((s) => s.setTouring);
  const dataVersion = useModelStore((s) => s.dataVersion);
  const role = useRoleStore((s) => s.tables);
  const tried = useScenarioStore((s) => s.values);
  const [made, setMade] = useState<{ pageId: string; steps: TourStep[] } | null>(null);
  // -1 = langkah terakhir (setelah kembali ke halaman sebelumnya).
  const [at, setAt] = useState(0);
  const next = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement);

  useEffect(() => {
    let cancelled = false;
    void collectPage(page, env).then((c) => !cancelled && setMade({ pageId: page.id, steps: tourSteps(page, c, t) }));
    return () => {
      cancelled = true;
    };
  }, [page, env, t, filter, dataVersion, role, tried]);

  const steps = made?.pageId === page.id ? made.steps : null;
  const index = steps ? (at < 0 ? steps.length - 1 : Math.min(at, steps.length - 1)) : 0;
  const step = steps?.[index];
  const place = pages.findIndex((p) => p.id === page.id);
  const after = pages[place + 1];
  const before = pages[place - 1];
  const last = !!steps && index >= steps.length - 1;

  const open = useCallback(
    (id: string, to: number) => {
      setAt(to);
      setPage(id);
    },
    [setPage],
  );
  const forward = useCallback(() => {
    if (!steps) return;
    if (!last) setAt(index + 1);
    else if (after) open(after.id, 0);
    else close(false);
  }, [steps, last, index, after, open, close]);
  const back = useCallback(() => {
    if (index > 0) setAt(index - 1);
    else if (before) open(before.id, -1);
  }, [index, before, open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const act = { ArrowRight: forward, PageDown: forward, ArrowLeft: back, PageUp: back, Escape: () => close(false) }[e.key];
      if (!act) return;
      e.preventDefault();
      act();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [forward, back, close]);

  // Yang ditunjuk tetap jelas, yang lain dipudarkan. Ditandai lewat atribut supaya visual tidak digambar ulang.
  const ids = useMemo(() => step?.ids.join('|') ?? '', [step]);
  useEffect(() => {
    if (!ids) return;
    const frames = ids.split('|').flatMap((id) => [...document.querySelectorAll<HTMLElement>(`[data-visual-id="${CSS.escape(id)}"]`)]);
    document.documentElement.dataset.tour = 'on';
    for (const f of frames) f.dataset.tourNow = 'true';
    // Tidak muat bersama kotak kalimatnya: mulai dari atas, supaya judulnya terlihat.
    const tall = (frames[0]?.offsetHeight ?? 0) + 250 > (document.getElementById('main')?.clientHeight ?? window.innerHeight);
    frames[0]?.scrollIntoView({ block: tall ? 'start' : 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return () => {
      delete document.documentElement.dataset.tour;
      for (const f of frames) delete f.dataset.tourNow;
    };
  }, [ids]);

  useEffect(() => {
    next.current?.focus();
    const from = opener.current;
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      if (from instanceof HTMLElement) from.focus();
    };
  }, []);

  const what = filter?.tuples.map((tp) => tp.map((v) => String(v ?? '')).join(', ')).join('; ');
  return (
    <aside className="tour" aria-label={t('tour.label')} data-testid="tour">
      <div className="tour-words" aria-live="polite">
        <p className="tour-place">{steps ? t('tour.place', { i: steps.length ? index + 1 : 0, n: steps.length, page: page.name }) : page.name}</p>
        {step ? (
          <>
            <h2>{step.title}</h2>
            <p data-testid="tour-text">
              {step.text} {step.auto && <AutoBadge changed={step.text} />}
            </p>
          </>
        ) : (
          <p>{steps ? t('tour.nothing') : '…'}</p>
        )}
        {what && (
          <p className="tour-only">
            {t('tour.only', { what })}{' '}
            <button type="button" onClick={() => clear(page.id, null)}>
              {t('tour.all')}
            </button>
          </p>
        )}
      </div>
      <div className="tour-buttons">
        <button type="button" onClick={back} disabled={index === 0 && !before}>
          {t('tour.back')}
        </button>
        <button type="button" ref={next} className="tour-next" onClick={forward} data-testid="tour-next">
          {!last ? t('tour.next') : after ? t('tour.nextPage', { page: after.name }) : t('tour.done')}
        </button>
        {document.fullscreenEnabled && (
          <button type="button" className="tour-quiet" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}>
            {t('tour.full')}
          </button>
        )}
        <button type="button" className="tour-quiet" onClick={() => close(false)}>
          {t('tour.close')}
        </button>
      </div>
    </aside>
  );
}
