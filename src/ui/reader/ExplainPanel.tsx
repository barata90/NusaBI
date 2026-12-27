import { useEffect, useMemo, useRef } from 'react';
import { effectOnPage, explainClick } from '../../explain/click';
import { useModelStore } from '../../model/store';
import { localToday } from '../../report/filterPane';
import { useReportStore } from '../../report/store';
import type { CrossFilter, Page, VisualConfig } from '../../report/types';
import { pathOf } from '../../visuals/analysisExplain';
import { useChartEnv } from '../../visuals/chartEnv';
import { useQueryBuilder, useVisualData } from '../../visuals/useVisualData';
import { asTouch } from './clickHint';
import { tapped } from './tapped';

/** Muncul setiap kali sebuah titik diklik: apa yang diklik, artinya dibanding yang lain, dan catatan penyusun laporan. */
export function ExplainPanel({ page, filter, onClear }: { page: Page; filter: CrossFilter; onClear(): void }) {
  const source = page.visuals.find((v) => v.id === filter.sourceVisualId);
  if (!source) return null;
  return <Explain page={page} visual={source} filter={filter} onClear={onClear} />;
}

function Explain({ page, visual, filter, onClear }: { page: Page; visual: VisualConfig; filter: CrossFilter; onClear(): void }) {
  const env = useChartEnv();
  const builder = useQueryBuilder();
  const measures = useModelStore((s) => s.measures);
  const glossary = useReportStore((s) => s.glossary);
  const reportFilters = useReportStore((s) => s.filters);
  // Uraian bertahap dihitung menurut langkah yang dibuka pembaca, bukan menurut langkah bawaan laporan.
  const runtime = useMemo(() => (visual.type === 'breakdown' ? { breakdown: pathOf(visual, filter) } : {}), [visual, filter]);
  const data = useVisualData(visual, runtime);
  const text = useMemo(() => (data.status === 'ready' ? explainClick({ visual, filter, queries: data.queries, results: data.results, env, glossary }) : null), [visual, filter, data, env, glossary]);
  const effect = useMemo(() => effectOnPage(builder, page, filter, measures, { reportFilters, today: localToday() }), [builder, page, filter, measures, reportFilters]);
  // Yang baru diklik tetap terlihat: bila tertutup penjelasannya, halamannya digulir sampai titik itu berada di atasnya.
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const [el, main] = [box.current, document.getElementById('main')];
    if (!text || !tapped.y || !el || !main) return;
    const under = tapped.y - el.getBoundingClientRect().top + 48;
    tapped.y = 0;
    if (under > 0) main.scrollBy({ top: under, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [text]);
  return (
    <section ref={box} className="reader-explain" role="status" aria-live="polite" data-testid="explain">
      <div className="reader-explain-text">
        <p className="reader-explain-auto">
          <span className="click-ring" aria-hidden="true" />
          <b>{env.t('auto.explain')}</b>
          <span key={JSON.stringify(filter.tuples)} className="auto-now">
            {asTouch(env.t('auto.now'))}
          </span>
        </p>
        <h2>{text?.title ?? (data.status === 'error' ? filter.tuples.at(-1)!.map(String).join(', ') : '\u00a0')}</h2>
        {text?.said.map((x) => <p key={x}>{x}</p>)}
        {text?.notes.map((x) => (
          <p key={x} className="reader-explain-note">
            {x}
          </p>
        ))}
        {visual.options.next && <p className="reader-explain-next">{visual.options.next}</p>}
        {effect.length > 0 && <p className="reader-explain-scope">{effect.map((e) => env.t(e.key, { n: e.n ?? 0, m: e.m ?? 0 })).join(' ')}</p>}
      </div>
      <button type="button" onClick={onClear}>
        {env.t('reader.clear')}
      </button>
    </section>
  );
}
