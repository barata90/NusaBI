import { useDroppable } from '@dnd-kit/core';
import { useT, type MessageKey } from '../../i18n';
import { findVisual, useReportStore } from '../../report/store';
import type { FieldRef, ImplicitAgg, SlicerMode, SortMode, Stacking, VisualConfig, VisualType } from '../../report/types';
import { fieldLabel } from '../../visuals/chartEnv';
import { useQueryBuilder } from '../../visuals/useVisualData';
import { CF_VISUALS, VISUAL_ORDER, VISUALS, type WellDef } from '../../visuals/registry';
import { Icon, type IconName } from '../common/Icon';
import { ConditionalFormatSection } from './ConditionalFormatPane';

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
              {VISUAL_ORDER.map((type) => (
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
            <input
              id="vis-title"
              className="input h-8"
              placeholder={t('opt.titlePlaceholder')}
              value={visual.title ?? ''}
              onChange={(e) => updateVisual(visual.id, { title: e.target.value || undefined })}
            />
          </div>
          <FormatOptions visual={visual} />
          {CF_VISUALS.includes(visual.type) && <ConditionalFormatSection visual={visual} />}
        </div>
      </section>
    </div>
  );
}

function FormatOptions({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const update = useReportStore((s) => s.updateOptions);
  const o = visual.options;
  const type = visual.type;
  const check = (key: 'showLegend' | 'dataLabels' | 'donut' | 'smooth' | 'totals' | 'singleSelect', label: MessageKey, def: boolean) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={o[key] ?? def} onChange={(e) => update(visual.id, { [key]: e.target.checked })} />
      {t(label)}
    </label>
  );
  const isCartesian = ['bar', 'column', 'line', 'area'].includes(type);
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
      {(isCartesian || type === 'pie') && (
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
      {(isCartesian || type === 'pie' || type === 'scatter') && (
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
      {type === 'pie' && check('donut', 'opt.donut', true)}
      {type === 'line' && check('smooth', 'opt.smooth', false)}
      {(type === 'table' || type === 'matrix') && check('totals', 'opt.totals', true)}
      {type === 'slicer' && (
        <>
          <div>
            <label className="label" htmlFor="opt-slicer">
              {t('opt.slicerMode')}
            </label>
            <select id="opt-slicer" className="input h-8" value={o.slicerMode ?? 'list'} onChange={(e) => update(visual.id, { slicerMode: e.target.value as SlicerMode })}>
              <option value="list">{t('opt.slicerList')}</option>
              <option value="dropdown">{t('opt.slicerDropdown')}</option>
              <option value="dateRange">{t('opt.slicerDateRange')}</option>
              <option value="numberRange">{t('opt.slicerNumberRange')}</option>
            </select>
          </div>
          {(o.slicerMode ?? 'list') !== 'dateRange' && (o.slicerMode ?? 'list') !== 'numberRange' && check('singleSelect', 'opt.singleSelect', false)}
        </>
      )}
    </>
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
