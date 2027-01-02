import { AnalysisOptions } from './AnalysisOptions';
import { useDroppable } from '@dnd-kit/core';
import { useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { importGeoFile } from '../../app/actions';
import { applyWorldMap } from '../../app/composer';
import { useLocale, useT, type MessageKey } from '../../i18n';
import { useModelStore } from '../../model/store';
import { findVisual, useReportStore } from '../../report/store';
import { syncConflicts, syncMembers } from '../../report/sync';
import type {
  ButtonAction,
  ButtonIcon,
  ButtonOptions,
  ButtonStyle,
  AnomalyOptions,
  ColorScaleId,
  ForecastOptions,
  FieldRef,
  InsightGrain,
  InsightOptions,
  RobustSettings,
  ImplicitAgg,
  SlicerMode,
  SortMode,
  Stacking,
  VisualConfig,
  VisualType,
} from '../../report/types';
import { fieldLabel } from '../../visuals/chartEnv';
import { PALETTES } from '../../visuals/theme';
import { formatBytes } from '../../visuals/format';
import { GEO_EMBED_LIMIT, propertyMatchCounts, suggestProperty } from '../../visuals/geo';
import { useQueryBuilder, useVisualData } from '../../visuals/useVisualData';
import { CF_VISUALS, VISUAL_ORDER, VISUALS, type WellDef } from '../../visuals/registry';
import { Icon, type IconName } from '../common/Icon';
import { ConditionalFormatSection } from './ConditionalFormatPane';
import { Reactions } from './Reactions';
import { insightGrain } from '../../insights/queries';
import { isTemporalType, type DatePart } from '../../model/types';

const DATE_PARTS: DatePart[] = ['year', 'quarter', 'month', 'day'];
import { DEFAULT_THRESHOLD, DEFAULT_WINDOW, THRESHOLD_MAX, THRESHOLD_MIN, WINDOW_MAX, WINDOW_MIN } from '../../insights/stats';
import { FORECAST_FAMILIES, INTERVAL_LEVELS, type ForecastFamily, type ForecastScale, type IntervalLevel } from '../../forecast/select';
import { MAX_HORIZON, MAX_SEASON } from '../../visuals/forecastData';

export const VISUAL_ICON: Record<VisualType, IconName> = {
  card: 'vCard',
  kpi: 'vKpi',
  bar: 'vBar',
  column: 'vColumn',
  line: 'vLine',
  area: 'vArea',
  pie: 'vPie',
  scatter: 'vScatter',
  table: 'vTable',
  matrix: 'vMatrix',
  slicer: 'vSlicer',
  button: 'vButton',
  waterfall: 'vWaterfall',
  funnel: 'vFunnel',
  gauge: 'vGauge',
  treemap: 'vTreemap',
  heatmap: 'vHeatmap',
  map: 'vMap',
  insight: 'vInsight',
  text: 'vText',
  timeline: 'vTimeline',
  changes: 'vChanges',
  lines: 'vLines',
  calendar: 'vCalendar',
  dots: 'vDots',
  process: 'vProcess',
  reading: 'vReading',
  walk: 'vWalk',
  pyramid: 'vPyramid',
  flow: 'vFlow',
  board: 'vBoard',
  compare: 'vCompare',
  drivers: 'vDrivers',
  breakdown: 'vBreakdown',
  groups: 'vGroups',
  cohort: 'vCohort',
  multiples: 'vMultiples',
  parameter: 'vParameter',
  sensitivity: 'vSensitivity',
};

export function VisualizationsPane() {
  const t = useT();
  const addVisual = useReportStore((s) => s.addVisual);
  const selectedId = useReportStore((s) => s.selectedVisualId);
  const pages = useReportStore((s) => s.pages);
  const found = selectedId ? findVisual(pages, selectedId) : null;

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)]" aria-label={t('pane.visuals')}>
      <div className="border-b border-[var(--border)] p-3">
        <h2 className="panel-title mb-2">{t('pane.visuals')}</h2>
        <div className="grid grid-cols-6 gap-1">
          {VISUAL_ORDER.map((type) => (
            <button
              key={type}
              type="button"
              className="icon-btn h-9 w-9 border border-[var(--border)]"
              onClick={() => addVisual(type)}
              aria-label={t('pane.addVisual', { name: t(VISUALS[type].label) })}
              title={t('pane.addVisual', { name: t(VISUALS[type].label) })}
              data-testid={`add-${type}`}
            >
              <Icon name={VISUAL_ICON[type]} size={18} />
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {found ? <VisualSettings visual={found.visual} /> : <p className="text-sm text-[var(--text-muted)]">{t('pane.noSelection')}</p>}
      </div>
    </aside>
  );
}

function VisualSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const def = VISUALS[visual.type];
  const updateVisual = useReportStore((s) => s.updateVisual);
  const updateOptions = useReportStore((s) => s.updateOptions);
  if (visual.type === 'button') {
    return (
      <section>
        <h3 className="panel-title mb-2">{t('pane.format')}</h3>
        <ButtonSettings visual={visual} />
      </section>
    );
  }
  if (visual.type === 'text') {
    const text = visual.options.text ?? {};
    const change = (part: { heading?: string; body?: string }) => updateVisual(visual.id, { options: { ...visual.options, text: { ...text, ...part } } });
    return (
      <section className="space-y-2">
        <h3 className="panel-title mb-2">{t('pane.format')}</h3>
        <label className="label" htmlFor="text-heading">
          {t('text.heading')}
        </label>
        <LiveField id="text-heading" value={text.heading ?? ''} onChange={(heading) => change({ heading })} />
        <label className="label" htmlFor="text-body">
          {t('text.body')}
        </label>
        <LiveField id="text-body" long value={text.body ?? ''} onChange={(body) => change({ body })} />
        <LiveHint />
        <Reactions visual={visual} />
      </section>
    );
  }
  return (
    <div className="space-y-4">
      <section>
        <h3 className="panel-title mb-2">{t('pane.build')}</h3>
        <div className="space-y-2">
          {def.wells.map((well) => (
            <Well key={well.id} visual={visual} well={well} />
          ))}
        </div>
      </section>
      <section>
        <h3 className="panel-title mb-2">{t('pane.format')}</h3>
        <div className="space-y-2">
          <div>
            <label className="label" htmlFor="vis-type">
              {t('pane.visuals')}
            </label>
            <select id="vis-type" className="input h-8" value={visual.type} onChange={(e) => updateVisual(visual.id, { type: e.target.value as VisualType })}>
              {VISUAL_ORDER.filter((type) => type !== 'button' && type !== 'text').map((type) => (
                <option key={type} value={type}>
                  {t(VISUALS[type].label)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="vis-title">
              {t('opt.title')}
            </label>
            <LiveField id="vis-title" placeholder={t('opt.titlePlaceholder')} value={visual.title ?? ''} onChange={(title) => updateVisual(visual.id, { title: title || undefined })} />
          </div>
          {(['subtitle', 'say'] as const).map((k) => (
            <div key={k}>
              <label className="label" htmlFor={`vis-${k}`}>
                {t(`opt.${k}`)}
              </label>
              <LiveField
                id={`vis-${k}`}
                long
                placeholder={k === 'say' ? t('opt.sayPlaceholder') : undefined}
                value={visual.options[k] ?? ''}
                onChange={(value) => updateOptions(visual.id, { [k]: value || undefined })}
              />
            </div>
          ))}
          <LiveHint />
          <FormatOptions visual={visual} />
          {CF_VISUALS.includes(visual.type) && <ConditionalFormatSection visual={visual} />}
          <Reactions visual={visual} />
        </div>
      </section>
    </div>
  );
}

/** Kolom teks yang dapat memuat angka hidup: memilih sebuah measure menyisipkan `{Nama measure}` di tempat kursor. */
function LiveField({ id, value, onChange, long, placeholder }: { id: string; value: string; onChange(v: string): void; long?: boolean; placeholder?: string }) {
  const t = useT();
  const measures = useModelStore((s) => s.measures);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const insert = (name: string) => {
    const at = field.current?.selectionStart ?? value.length;
    onChange(`${value.slice(0, at)}{${name}}${value.slice(field.current?.selectionEnd ?? at)}`);
    field.current?.focus();
  };
  const common = { id, ref: field, value, placeholder, onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value) };
  return (
    <div className="space-y-1">
      {long ? <textarea {...common} className="input min-h-16 py-1.5" /> : <input {...common} className="input h-8" />}
      {measures.length > 0 && (
        <select className="input h-7 text-xs" value="" aria-label={t('live.insert')} onChange={(e) => insert(e.target.value)}>
          <option value="" disabled>
            {t('live.insert')}
          </option>
          {measures.filter((m) => !m.hidden).map((m) => (
            <option key={m.id} value={m.name}>
              {m.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function LiveHint() {
  const t = useT();
  const first = useModelStore((s) => s.measures.find((m) => !m.hidden)?.name);
  return first ? <p className="text-xs text-[var(--text-muted)]">{t('live.hint', { example: `{${first}}` })}</p> : null;
}

function FormatOptions({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const o = visual.options;
  const type = visual.type;
  const check = (
    key: 'step' | 'endLabels' | 'wrap' | 'overlap' | 'required' | 'showLegend' | 'dataLabels' | 'donut' | 'smooth' | 'totals' | 'singleSelect' | 'showTotal' | 'subtotals',
    label: MessageKey,
    def: boolean,
    disabled = false,
  ) => (
    <label className={`flex items-center gap-2 text-sm ${disabled ? 'opacity-60' : ''}`}>
      <input type="checkbox" checked={o[key] ?? def} disabled={disabled} onChange={(e) => update(visual.id, { [key]: e.target.checked })} data-testid={`opt-${key}`} />
      {t(label)}
    </label>
  );
  const isCartesian = ['bar', 'column', 'line', 'area'].includes(type);
  const sorted = isCartesian || type === 'pie' || type === 'waterfall' || type === 'funnel';
  const limited = isCartesian || type === 'pie' || type === 'scatter' || type === 'waterfall' || type === 'funnel' || type === 'treemap' || type === 'multiples';
  const labelled = ['waterfall', 'funnel', 'treemap', 'heatmap', 'map'].includes(type);
  return (
    <>
      {(type === 'bar' || type === 'column' || type === 'area') && (
        <div>
          <label className="label" htmlFor="opt-stack">
            {t('opt.stacking')}
          </label>
          <select id="opt-stack" className="input h-8" value={o.stacking ?? 'clustered'} onChange={(e) => update(visual.id, { stacking: e.target.value as Stacking })}>
            <option value="clustered">{t('opt.clustered')}</option>
            <option value="stacked">{t('opt.stacked')}</option>
            <option value="percent">{t('opt.percent')}</option>
          </select>
        </div>
      )}
      {sorted && (
        <div>
          <label className="label" htmlFor="opt-sort">
            {t('opt.sort')}
          </label>
          <select id="opt-sort" className="input h-8" value={o.sort ?? 'axisAsc'} onChange={(e) => update(visual.id, { sort: e.target.value as SortMode })}>
            <option value="valueDesc">{t('opt.sortValueDesc')}</option>
            <option value="valueAsc">{t('opt.sortValueAsc')}</option>
            <option value="axisAsc">{t('opt.sortAxisAsc')}</option>
            <option value="axisDesc">{t('opt.sortAxisDesc')}</option>
          </select>
        </div>
      )}
      {limited && (
        <div>
          <label className="label" htmlFor="opt-max">
            {t('opt.maxCategories')}
          </label>
          <input
            id="opt-max"
            type="number"
            min={1}
            max={5000}
            className="input h-8"
            value={o.maxCategories ?? ''}
            onChange={(e) => update(visual.id, { maxCategories: Math.max(1, Math.min(5000, Number(e.target.value) || 1)) })}
          />
        </div>
      )}
      {(isCartesian || type === 'pie' || type === 'scatter') && check('showLegend', 'opt.legend', true)}
      {(isCartesian || type === 'pie') && check('dataLabels', 'opt.dataLabels', type === 'pie')}
      {labelled && check('dataLabels', 'opt.dataLabels', true)}
      {type === 'waterfall' && (
        <>
          {check('showTotal', 'opt.showTotal', true)}
          {check('subtotals', 'opt.subtotals', true, !visual.fields.group?.length)}
          {!visual.fields.group?.length && <p className="text-xs text-[var(--text-muted)]">{t('opt.subtotalsHint')}</p>}
        </>
      )}
      {type === 'funnel' && (
        <div>
          <label className="label" htmlFor="opt-funnel-pct">
            {t('opt.funnelPercent')}
          </label>
          <select
            id="opt-funnel-pct"
            className="input h-8"
            value={o.funnelPercent ?? 'first'}
            onChange={(e) => update(visual.id, { funnelPercent: e.target.value as 'first' | 'previous' })}
          >
            <option value="first">{t('opt.funnelFirst')}</option>
            <option value="previous">{t('opt.funnelPrevious')}</option>
          </select>
        </div>
      )}
      {type === 'gauge' && <GaugeRange visual={visual} />}
      {(type === 'heatmap' || type === 'map') && (
        <div>
          <label className="label" htmlFor="opt-scale">
            {t('opt.colorScale')}
          </label>
          <select id="opt-scale" className="input h-8" value={o.colorScale ?? 'blue'} onChange={(e) => update(visual.id, { colorScale: e.target.value as ColorScaleId })}>
            {SCALE_COLORS.map((c) => (
              <option key={c} value={c}>
                {t('opt.scaleSequential', { color: t(`cf.color.${c}`).toLowerCase() })}
              </option>
            ))}
            <option value="pink">{t('opt.scaleSequential', { color: t('cf.color.pink').toLowerCase() })}</option>
            <option value="palette">{t('opt.scalePalette')}</option>
            <option value="diverging">{t('opt.scaleDiverging')}</option>
          </select>
        </div>
      )}
      {type === 'map' && <MapSettings visual={visual} />}
      {type === 'pie' && check('donut', 'opt.donut', true)}
      {type === 'line' && check('smooth', 'opt.smooth', false)}
      {(type === 'line' || type === 'area') && check('step', 'opt.step', false)}
      {type === 'line' && check('endLabels', 'opt.endLabels', false)}
      {(type === 'table' || type === 'matrix') && check('totals', 'opt.totals', true)}
      {type === 'table' && check('wrap', 'opt.wrap', false)}
      {type === 'reading' && check('overlap', 'opt.overlap', false)}
      {type === 'slicer' && o.singleSelect && check('required', 'opt.required', false)}
      {(type === 'reading' || type === 'groups' || type === 'flow') &&
        (['one', 'many'] as const).map((k) => (
          <div key={k}>
            <label className="label" htmlFor={`opt-word-${k}`}>
              {t(`opt.word.${k}`)}
            </label>
            <input id={`opt-word-${k}`} className="input h-8" value={o.words?.[k] ?? ''} placeholder={t(`reading.${k}`)} onChange={(e) => update(visual.id, { words: { ...o.words, [k]: e.target.value } })} />
          </div>
        ))}
      {isCartesian && !visual.fields.legend?.length && <SeriesColors visual={visual} />}
      {type === 'slicer' && (
        <>
          <div>
            <label className="label" htmlFor="opt-slicer">
              {t('opt.slicerMode')}
            </label>
            <select id="opt-slicer" className="input h-8" value={o.slicerMode ?? 'list'} onChange={(e) => update(visual.id, { slicerMode: e.target.value as SlicerMode })}>
              <option value="list">{t('opt.slicerList')}</option>
              <option value="dropdown">{t('opt.slicerDropdown')}</option>
              <option value="buttons">{t('opt.slicerButtons')}</option>
              <option value="dateRange">{t('opt.slicerDateRange')}</option>
              <option value="numberRange">{t('opt.slicerNumberRange')}</option>
            </select>
          </div>
          {(o.slicerMode ?? 'list') !== 'dateRange' && (o.slicerMode ?? 'list') !== 'numberRange' && check('singleSelect', 'opt.singleSelect', false)}
          <SyncSettings visual={visual} />
        </>
      )}
      {(type === 'pie' || type === 'treemap') && <OthersSettings visual={visual} />}
      {(type === 'line' || type === 'area') && <AnomalySettings visual={visual} />}
      {type === 'insight' && <InsightSettings visual={visual} />}
      <AnalysisOptions visual={visual} />
    </>
  );
}

/** Ambang skor-z dan jendela median bergerak (kosong = bawaan). */
function RobustFields({ value, onChange, testId }: { value: RobustSettings; onChange(v: RobustSettings): void; testId: string }) {
  const t = useT();
  const thresholdId = useId();
  const windowId = useId();
  const parse = (raw: string) => (raw.trim() === '' || !Number.isFinite(Number(raw)) ? undefined : Number(raw));
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor={thresholdId}>
            {t('opt.threshold')}
          </label>
          <input
            id={thresholdId}
            type="number"
            min={THRESHOLD_MIN}
            max={THRESHOLD_MAX}
            step={0.5}
            className="input h-8"
            placeholder={String(DEFAULT_THRESHOLD)}
            value={value.threshold ?? ''}
            onChange={(e) => onChange({ ...value, threshold: parse(e.target.value) })}
            data-testid={`${testId}-threshold`}
          />
        </div>
        <div>
          <label className="label" htmlFor={windowId}>
            {t('opt.window')}
          </label>
          <input
            id={windowId}
            type="number"
            min={WINDOW_MIN}
            max={WINDOW_MAX}
            step={2}
            className="input h-8"
            placeholder={String(DEFAULT_WINDOW)}
            value={value.window ?? ''}
            onChange={(e) => onChange({ ...value, window: parse(e.target.value) })}
            data-testid={`${testId}-window`}
          />
        </div>
      </div>
      <p className="text-xs text-[var(--text-muted)]">{t('opt.robustHint')}</p>
    </>
  );
}

/** Garis dan area: deteksi anomali pada measure pertama (Sub-fase 3A). */
function AnomalySettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const anomaly = visual.options.anomaly ?? { enabled: false };
  const set = (next: AnomalyOptions) => update(visual.id, { anomaly: next });
  return (
    <fieldset className="space-y-1.5 rounded-md border border-[var(--border)] p-2" data-testid="anomaly-settings">
      <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">{t('opt.analytics')}</legend>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={anomaly.enabled} onChange={(e) => set({ ...anomaly, enabled: e.target.checked })} data-testid="opt-anomaly" />
        {t('opt.anomaly')}
      </label>
      <p className="text-xs text-[var(--text-muted)]">{t('opt.anomalyHint')}</p>
      {anomaly.enabled && <RobustFields value={anomaly} onChange={(v) => set({ ...anomaly, ...v })} testId="anomaly" />}
      {anomaly.enabled && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={anomaly.weekday ?? false} onChange={(e) => set({ ...anomaly, weekday: e.target.checked || undefined })} data-testid="opt-anomaly-weekday" />
          {t('opt.anomalyWeekday')}
        </label>
      )}
      <ForecastSettings visual={visual} />
    </fieldset>
  );
}

/** Garis dan area: peramalan measure pertama (Sub-fase 3D). Isian kosong = nilai otomatis. */
function ForecastSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const forecast = visual.options.forecast ?? { enabled: false };
  const set = (next: ForecastOptions) => update(visual.id, { forecast: next });
  const horizonId = useId();
  const seasonId = useId();
  const modelId = useId();
  const scaleId = useId();
  const levelId = useId();
  const ignoreId = useId();
  const parseInt = (raw: string, min: number, max: number) => {
    if (raw.trim() === '') return undefined;
    const n = Math.round(Number(raw));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
  };
  const auto = t('opt.forecastAuto');
  return (
    <div className="space-y-1.5 border-t border-[var(--border)] pt-1.5" data-testid="forecast-settings">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={forecast.enabled} onChange={(e) => set({ ...forecast, enabled: e.target.checked })} data-testid="opt-forecast" />
        {t('opt.forecast')}
      </label>
      <p className="text-xs text-[var(--text-muted)]">{t('opt.forecastHint')}</p>
      {forecast.enabled && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor={horizonId}>
                {t('opt.forecastHorizon')}
              </label>
              <input
                id={horizonId}
                type="number"
                min={1}
                max={MAX_HORIZON}
                step={1}
                className="input h-8"
                placeholder={auto}
                value={forecast.horizon ?? ''}
                onChange={(e) => set({ ...forecast, horizon: parseInt(e.target.value, 1, MAX_HORIZON) })}
                data-testid="forecast-horizon"
              />
            </div>
            <div>
              <label className="label" htmlFor={seasonId}>
                {t('opt.forecastSeason')}
              </label>
              <input
                id={seasonId}
                type="number"
                min={1}
                max={MAX_SEASON}
                step={1}
                className="input h-8"
                placeholder={auto}
                value={forecast.season ?? ''}
                onChange={(e) => set({ ...forecast, season: parseInt(e.target.value, 1, MAX_SEASON) })}
                data-testid="forecast-season"
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor={modelId}>
              {t('opt.forecastModel')}
            </label>
            <select
              id={modelId}
              className="input h-8"
              value={forecast.model ?? 'auto'}
              onChange={(e) => set({ ...forecast, model: e.target.value === 'auto' ? undefined : (e.target.value as ForecastFamily) })}
              data-testid="forecast-model"
            >
              <option value="auto">{t('opt.forecastModelAuto')}</option>
              {FORECAST_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {t(`forecast.model.${f}` as MessageKey)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor={scaleId}>
                {t('opt.forecastScale')}
              </label>
              <select
                id={scaleId}
                className="input h-8"
                value={forecast.scale ?? 'auto'}
                onChange={(e) => set({ ...forecast, scale: e.target.value === 'auto' ? undefined : (e.target.value as ForecastScale) })}
                data-testid="forecast-scale"
              >
                <option value="auto">{t('opt.forecastScaleAuto')}</option>
                <option value="linear">{t('opt.forecastScaleLinear')}</option>
                <option value="log">{t('opt.forecastScaleLog')}</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor={levelId}>
                {t('opt.forecastLevel')}
              </label>
              <select
                id={levelId}
                className="input h-8"
                value={String(forecast.level ?? 95)}
                onChange={(e) => set({ ...forecast, level: Number(e.target.value) as IntervalLevel })}
                data-testid="forecast-level"
              >
                {[0 as IntervalLevel, ...INTERVAL_LEVELS].map((l) => (
                  <option key={l} value={String(l)}>
                    {l === 0 ? t('opt.forecastLevelNone') : `${l}%`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor={ignoreId}>
              {t('opt.forecastIgnore')}
            </label>
            <input
              id={ignoreId}
              type="number"
              min={0}
              max={MAX_HORIZON}
              step={1}
              className="input h-8"
              placeholder="0"
              value={forecast.ignoreLast ?? ''}
              onChange={(e) => {
                const n = parseInt(e.target.value, 0, MAX_HORIZON);
                set({ ...forecast, ignoreLast: n === 0 ? undefined : n });
              }}
              data-testid="forecast-ignore"
            />
          </div>
          <p className="text-xs text-[var(--text-muted)]">{t('opt.forecastSettingsHint')}</p>
        </>
      )}
    </div>
  );
}

/** Visual Insight: satuan periode dan parameter statistik. */
function InsightSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const insight = visual.options.insight ?? {};
  const set = (next: InsightOptions) => update(visual.id, { insight: next });
  const grainId = useId();
  const auto = insightGrain(visual.fields.axis ?? [], undefined);
  return (
    <fieldset className="space-y-1.5 rounded-md border border-[var(--border)] p-2" data-testid="insight-settings">
      <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">{t('opt.insight')}</legend>
      <div>
        <label className="label" htmlFor={grainId}>
          {t('opt.grain')}
        </label>
        <select
          id={grainId}
          className="input h-8"
          value={insight.grain ?? ''}
          onChange={(e) => set({ ...insight, grain: (e.target.value || undefined) as InsightGrain | undefined })}
          data-testid="insight-grain"
        >
          <option value="">{t('opt.grain.auto', { grain: t(`opt.grain.${auto}`).toLowerCase() })}</option>
          {(['day', 'month', 'quarter', 'year'] as const).map((g) => (
            <option key={g} value={g}>
              {t(`opt.grain.${g}`)}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-[var(--text-muted)]">{t('opt.grainHint')}</p>
      </div>
      <RobustFields value={insight} onChange={(v) => set({ ...insight, ...v })} testId="insight" />
    </fieldset>
  );
}

const SCALE_COLORS = ['blue', 'teal', 'green', 'orange', 'purple'] as const;

/**
 * Sinkronisasi slicer antar halaman: nama grup dan halaman tempat slicer ini disinkronkan.
 * Mencentang halaman menambahkan salinan slicer (dalam grup yang sama) ke halaman itu.
 */
function SyncSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const pages = useReportStore((s) => s.pages);
  const setSyncGroup = useReportStore((s) => s.setSyncGroup);
  const syncToPage = useReportStore((s) => s.syncSlicerToPage);
  const groupId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const group = visual.options.syncGroup ?? '';
  const members = syncMembers(pages, visual);
  const conflicts = syncConflicts(pages, visual);
  const ownPage = pages.find((p) => p.visuals.some((v) => v.id === visual.id));
  const commit = () => {
    if (draft !== null && draft.trim() !== group) setSyncGroup(visual.id, draft.trim() || null);
    setDraft(null);
  };
  return (
    <fieldset className="space-y-1.5 rounded-md border border-[var(--border)] p-2" data-testid="sync-settings">
      <legend className="px-1 text-xs font-semibold text-[var(--text-secondary)]">{t('sync.title')}</legend>
      <div>
        <label className="label" htmlFor={groupId}>
          {t('sync.group')}
        </label>
        <input
          id={groupId}
          className="input h-8"
          placeholder={t('sync.groupPlaceholder')}
          value={draft ?? group}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          data-testid="sync-group"
        />
      </div>
      <p className="text-xs text-[var(--text-muted)]">{t('sync.pagesHint')}</p>
      <ul className="space-y-0.5">
        {pages.map((p) => {
          const own = p.id === ownPage?.id;
          const on = own || members.some((m) => m.page.id === p.id);
          return (
            <li key={p.id}>
              <label className={`flex items-center gap-2 text-sm ${own ? 'opacity-70' : ''}`}>
                <input type="checkbox" checked={on} disabled={own} onChange={(e) => syncToPage(visual.id, p.id, e.target.checked)} data-testid={`sync-page-${p.name}`} />
                <span className="truncate">{p.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {conflicts.length > 0 && (
        <p className="text-xs text-[var(--danger)]" role="note">
          <Icon name="alert" size={12} className="mr-1 inline" />
          {t('sync.conflict', { pages: [...new Set(conflicts.map((c) => c.page.name))].join(', ') })}
        </p>
      )}
    </fieldset>
  );
}

/** Kategori "Lainnya" (pai/donat, treemap): N terbesar atau ambang persen; nilainya dihitung engine. */
function OthersSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const modeId = useId();
  const valueId = useId();
  const others = visual.options.others ?? { mode: 'off' as const };
  const set = (patch: Partial<typeof others>) => update(visual.id, { others: { ...others, ...patch } });
  return (
    <div className="space-y-1" data-testid="others-settings">
      <label className="label" htmlFor={modeId}>
        {t('others.mode')}
      </label>
      <select id={modeId} className="input h-8" value={others.mode} onChange={(e) => set({ mode: e.target.value as 'off' | 'topN' | 'percent' })} data-testid="others-mode">
        <option value="off">{t('others.off')}</option>
        <option value="topN">{t('others.topN')}</option>
        <option value="percent">{t('others.percent')}</option>
      </select>
      {others.mode !== 'off' && (
        <>
          <label className="label" htmlFor={valueId}>
            {t(others.mode === 'topN' ? 'others.n' : 'others.threshold')}
          </label>
          <input
            id={valueId}
            type="number"
            min={others.mode === 'topN' ? 1 : 0.1}
            max={others.mode === 'topN' ? 100 : 50}
            step={others.mode === 'topN' ? 1 : 0.5}
            className="input h-8"
            value={others.mode === 'topN' ? (others.n ?? 5) : (others.percent ?? 5)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isFinite(v)) return;
              if (others.mode === 'topN') set({ n: Math.max(1, Math.min(100, Math.floor(v))) });
              else set({ percent: Math.max(0.1, Math.min(50, v)) });
            }}
            data-testid="others-value"
          />
          <p className="text-xs text-[var(--text-muted)]">{t('others.hint')}</p>
        </>
      )}
    </div>
  );
}

/** Batas gauge tetap; kosong = otomatis. Sumur Minimum/Maksimum (measure) didahulukan. */
function GaugeRange({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor="opt-gauge-min">
            {t('opt.gaugeMin')}
          </label>
          <input
            id="opt-gauge-min"
            type="number"
            className="input h-8"
            placeholder={t('opt.gaugeAuto')}
            value={visual.options.gaugeMin ?? ''}
            disabled={!!visual.fields.min?.length}
            onChange={(e) => update(visual.id, { gaugeMin: num(e.target.value) })}
          />
        </div>
        <div>
          <label className="label" htmlFor="opt-gauge-max">
            {t('opt.gaugeMax')}
          </label>
          <input
            id="opt-gauge-max"
            type="number"
            className="input h-8"
            placeholder={t('opt.gaugeAuto')}
            value={visual.options.gaugeMax ?? ''}
            disabled={!!visual.fields.max?.length}
            onChange={(e) => update(visual.id, { gaugeMax: num(e.target.value) })}
          />
        </div>
      </div>
      <p className="text-xs text-[var(--text-muted)]">{t('opt.gaugeHint')}</p>
    </div>
  );
}

/**
 * GeoJSON peta: pilih aset yang sudah diimpor atau impor berkas baru, lalu pilih properti fitur
 * yang dicocokkan dengan lokasi data (jumlah kecocokan ditampilkan per properti).
 */
function MapSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const locale = useLocale();
  const update = useReportStore((s) => s.updateOptions);
  const geo = useReportStore((s) => s.geo);
  const fileRef = useRef<HTMLInputElement>(null);
  const data = useVisualData(visual);
  const map = visual.options.map;
  const asset = geo.find((g) => g.id === map?.geoId);
  const keys = useMemo(() => (data.status === 'ready' ? (data.results.main?.rows ?? []).map((r) => r[0] ?? null) : []), [data]);
  const counts = useMemo(() => (asset?.data ? propertyMatchCounts(asset.data, asset.properties, keys) : null), [asset, keys]);
  const suggested = useMemo(() => (asset?.data ? suggestProperty(asset.data, asset.properties, keys) : undefined), [asset, keys]);
  const onFile = (file: File | undefined, assetId?: string) => {
    if (file) void importGeoFile(file, { visualId: visual.id, ...(assetId ? { assetId } : {}) });
  };
  return (
    <section className="space-y-2 rounded-lg border border-[var(--border)] p-2" aria-label={t('map.geo')}>
      <div>
        <label className="label" htmlFor="map-geo">
          {t('map.geo')}
        </label>
        <select
          id="map-geo"
          className="input h-8"
          value={map?.geoId ?? ''}
          onChange={(e) => update(visual.id, { map: e.target.value ? { geoId: e.target.value } : undefined })}
          data-testid="map-geo"
        >
          <option value="">{t('map.chooseGeo')}</option>
          {geo.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.fileName})
            </option>
          ))}
        </select>
      </div>
      <button type="button" className="btn w-full" onClick={() => void applyWorldMap(visual.id, keys.map(String))} data-testid="map-world">
        {t('map.world')}
      </button>
      <button type="button" className="btn w-full" onClick={() => fileRef.current?.click()}>
        {t('map.import')}
      </button>
      {asset?.data && map && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={map.focus ?? false} onChange={(e) => update(visual.id, { map: { ...map, focus: e.target.checked || undefined } })} data-testid="map-focus" />
          {t('map.focus')}
        </label>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".geojson,.json,application/geo+json,application/json"
        className="hidden"
        aria-label={t('map.import')}
        data-testid="map-geo-input"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {asset && (
        <p className="text-xs text-[var(--text-muted)]">
          {t('map.geoInfo', { n: asset.featureCount, size: formatBytes(asset.bytes, locale) })}
          {asset.bytes > GEO_EMBED_LIMIT && <span className="mt-0.5 block text-[var(--danger)]">{t('map.notEmbedded', { limit: formatBytes(GEO_EMBED_LIMIT, locale) })}</span>}
        </p>
      )}
      {asset && !asset.data && <p className="text-xs text-[var(--danger)]">{t('map.missingData', { name: asset.name, file: asset.fileName })}</p>}
      {asset?.data && (
        <div>
          <label className="label" htmlFor="map-property">
            {t('map.property')}
          </label>
          <select
            id="map-property"
            className="input h-8"
            value={map?.property ?? ''}
            onChange={(e) => update(visual.id, { map: { geoId: asset.id, ...(e.target.value ? { property: e.target.value } : {}), ...(map?.focus ? { focus: true } : {}) } })}
            data-testid="map-property"
          >
            <option value="">{t('map.propertyAuto', { name: suggested ?? '–' })}</option>
            {asset.properties.map((p) => (
              <option key={p} value={p}>
                {t('map.propertyOption', { name: p, n: counts?.get(p) ?? 0 })}
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}

const BUTTON_ICONS: ButtonIcon[] = ['none', 'arrowLeft', 'arrowRight', 'home', 'bookmark', 'filterOff', 'info'];
const BUTTON_STYLES: ButtonStyle[] = ['primary', 'secondary', 'outline', 'ghost'];
const BUTTON_ACTIONS: Array<ButtonAction['kind']> = ['none', 'page', 'bookmark', 'back', 'clearFilters'];

/** Pengaturan tombol: teks, ikon, gaya, aksi beserta tujuannya, dan tooltip. */
function ButtonSettings({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const pages = useReportStore((s) => s.pages);
  const bookmarks = useReportStore((s) => s.bookmarks);
  const o: ButtonOptions = { label: '', icon: 'none', style: 'primary', action: { kind: 'none' }, ...visual.options.button };
  const set = (patch: Partial<ButtonOptions>) => update(visual.id, { button: { ...o, ...patch } });
  const action = o.action;
  const setAction = (kind: ButtonAction['kind']) => {
    if (kind === 'page') set({ action: { kind, pageId: pages.find((p) => !p.visuals.some((v) => v.id === visual.id))?.id ?? pages[0]!.id } });
    else if (kind === 'bookmark') set({ action: { kind, bookmarkId: bookmarks[0]?.id ?? '' } });
    else set({ action: { kind } });
  };
  const missingPage = action.kind === 'page' && !pages.some((p) => p.id === action.pageId);
  const missingBookmark = action.kind === 'bookmark' && !bookmarks.some((b) => b.id === action.bookmarkId);
  return (
    <div className="space-y-2">
      <div>
        <label className="label" htmlFor="btn-label">
          {t('btn.label')}
        </label>
        <input id="btn-label" className="input h-8" value={o.label} placeholder={t('btn.defaultLabel')} onChange={(e) => set({ label: e.target.value })} />
      </div>
      <div>
        <label className="label" htmlFor="btn-icon">
          {t('btn.icon')}
        </label>
        <select id="btn-icon" className="input h-8" value={o.icon} onChange={(e) => set({ icon: e.target.value as ButtonIcon })}>
          {BUTTON_ICONS.map((i) => (
            <option key={i} value={i}>
              {t(`btn.icon.${i}`)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="btn-style">
          {t('btn.style')}
        </label>
        <select id="btn-style" className="input h-8" value={o.style} onChange={(e) => set({ style: e.target.value as ButtonStyle })}>
          {BUTTON_STYLES.map((st) => (
            <option key={st} value={st}>
              {t(`btn.style.${st}`)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="btn-action">
          {t('btn.action')}
        </label>
        <select id="btn-action" className="input h-8" value={action.kind} onChange={(e) => setAction(e.target.value as ButtonAction['kind'])} data-testid="btn-action">
          {BUTTON_ACTIONS.map((k) => (
            <option key={k} value={k}>
              {t(`btn.action.${k}`)}
            </option>
          ))}
        </select>
      </div>
      {action.kind === 'page' && (
        <div>
          <label className="label" htmlFor="btn-page">
            {t('btn.targetPage')}
          </label>
          <select id="btn-page" className="input h-8" value={action.pageId} onChange={(e) => set({ action: { kind: 'page', pageId: e.target.value } })} data-testid="btn-page">
            {missingPage && <option value={action.pageId}>⚠ {t('btn.choose')}</option>}
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {missingPage && <p className="mt-1 text-xs text-[var(--danger)]">{t('btn.missing.page')}</p>}
        </div>
      )}
      {action.kind === 'bookmark' && (
        <div>
          <label className="label" htmlFor="btn-bookmark">
            {t('btn.targetBookmark')}
          </label>
          <select
            id="btn-bookmark"
            className="input h-8"
            value={action.bookmarkId}
            onChange={(e) => set({ action: { kind: 'bookmark', bookmarkId: e.target.value } })}
            data-testid="btn-bookmark"
          >
            {missingBookmark && <option value={action.bookmarkId}>⚠ {t('btn.choose')}</option>}
            {bookmarks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          {missingBookmark && <p className="mt-1 text-xs text-[var(--danger)]">{bookmarks.length ? t('btn.missing.bookmark') : t('bm.empty')}</p>}
        </div>
      )}
      <div>
        <label className="label" htmlFor="btn-tooltip">
          {t('btn.tooltip')}
        </label>
        <input id="btn-tooltip" className="input h-8" value={o.tooltip ?? ''} placeholder={t('btn.tooltipPlaceholder')} onChange={(e) => set({ tooltip: e.target.value || undefined })} />
      </div>
    </div>
  );
}

const AGGS: ImplicitAgg[] = ['sum', 'avg', 'min', 'max', 'count', 'distinctcount'];

function Well({ visual, well }: { visual: VisualConfig; well: WellDef }) {
  const t = useT();
  const { setNodeRef, isOver, active } = useDroppable({ id: `well:${visual.id}:${well.id}`, data: { visualId: visual.id, well } });
  const refs = visual.fields[well.id] ?? [];
  const removeField = useReportStore((s) => s.removeField);
  const moveField = useReportStore((s) => s.moveField);
  const replaceField = useReportStore((s) => s.replaceField);
  const builder = useQueryBuilder();

  const label = (ref: FieldRef): string => {
    try {
      return fieldLabel(builder.resolve(ref), t);
    } catch {
      return '⚠ ' + (ref.kind === 'measure' ? ref.measureId : ref.column);
    }
  };
  const isDateColumn = (ref: FieldRef & { kind: 'column' }): boolean => {
    try {
      return isTemporalType(builder.resolve({ kind: 'column', tableId: ref.tableId, column: ref.column }).dataType);
    } catch {
      return false;
    }
  };

  return (
    <div
      ref={setNodeRef}
      className={`rounded-lg border p-2 transition-colors ${isOver ? 'border-[var(--accent)] bg-[var(--selected)]' : active ? 'border-dashed border-[var(--accent)]' : 'border-[var(--border)]'}`}
      data-testid={`well-${well.id}`}
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs font-semibold text-[var(--text-secondary)]">{t(well.label)}</span>
        {well.max && <span className="text-[10px] text-[var(--text-muted)]">{refs.length}/{well.max}</span>}
      </div>
      {refs.length === 0 && <p className="text-xs text-[var(--text-muted)]">{t('well.dropHere')}</p>}
      <ul className="space-y-1">
        {refs.map((ref, i) => {
          const name = label(ref);
          return (
            <li key={`${i}-${JSON.stringify(ref)}`} className="flex items-center gap-1 rounded-md bg-[var(--surface-2)] px-1.5 py-1 text-xs">
              <span className="min-w-0 flex-1 truncate" title={name}>
                {name}
              </span>
              {ref.kind === 'column' && isDateColumn(ref) && (
                // Bagian tanggal (Sub-fase 3A): sumbu harian untuk deteksi anomali memakai "Tanggal lengkap".
                <select
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-0.5 text-[11px]"
                  value={ref.datePart ?? ''}
                  aria-label={t('well.datePart', { name })}
                  onChange={(e) => {
                    const datePart = e.target.value as DatePart | '';
                    const plain: FieldRef = { kind: 'column', tableId: ref.tableId, column: ref.column };
                    replaceField(visual.id, well.id, i, datePart ? { ...plain, datePart } : plain);
                  }}
                  data-testid="well-date-part"
                >
                  <option value="">{t('well.datePart.full')}</option>
                  {DATE_PARTS.map((d) => (
                    <option key={d} value={d}>
                      {t(`datePart.${d}`)}
                    </option>
                  ))}
                </select>
              )}
              {ref.kind === 'aggregate' && (
                <select
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-0.5 text-[11px]"
                  value={ref.agg}
                  aria-label={t('well.aggregation', { name })}
                  onChange={(e) => replaceField(visual.id, well.id, i, { ...ref, agg: e.target.value as ImplicitAgg })}
                >
                  {AGGS.map((a) => (
                    <option key={a} value={a}>
                      {t(`agg.${a}`)}
                    </option>
                  ))}
                </select>
              )}
              {i > 0 && (
                <button type="button" className="icon-btn h-5 w-5" onClick={() => moveField(visual.id, well.id, i, i - 1)} aria-label={t('well.moveUp', { name })}>
                  <Icon name="arrowUp" size={12} />
                </button>
              )}
              <button type="button" className="icon-btn h-5 w-5" onClick={() => removeField(visual.id, well.id, i)} aria-label={t('well.remove', { name })}>
                <Icon name="x" size={12} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Warna satu seri: contoh warna dari palet laporan; pilihan disimpan sebagai nomor warna, jadi ikut berganti bila paletnya diganti. */
function SeriesColors({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const { mode, paletteId } = useReportStore((s) => s.theme);
  const slots = visual.options.slots ?? [];
  const count = Math.max(1, Math.min(4, visual.fields.values?.length ?? 1));
  const choose = (series: number, slot: number) => update(visual.id, { slots: Array.from({ length: count }, (_, i) => (i === series ? slot : (slots[i] ?? i))) });
  return (
    <fieldset>
      <legend className="label">{t('opt.seriesColor')}</legend>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="mb-1 flex gap-1.5">
          {PALETTES[paletteId][mode].map((color, slot) => (
            <button
              key={color}
              type="button"
              aria-label={t('opt.seriesColorOf', { series: i + 1, slot: slot + 1 })}
              aria-pressed={(slots[i] ?? i) === slot}
              className={`h-5 w-5 rounded-sm border ${(slots[i] ?? i) === slot ? 'border-[var(--text-primary)] ring-2 ring-[var(--accent)]/40' : 'border-[var(--border)]'}`}
              style={{ backgroundColor: color }}
              onClick={() => choose(i, slot)}
            />
          ))}
        </div>
      ))}
    </fieldset>
  );
}
