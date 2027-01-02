import { Fragment, memo, Suspense, useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import type { SortSpec } from '../../model/planner';
import type { Scalar } from '../../model/filters';
import { effectiveDrill, hierarchyFields } from '../../report/filterContext';
import { canDrillDown, drillDownPath, drillUp, levelAssignments, nextLevel, toggleCrossFilter } from '../../report/interactions';
import { GRID_COLS, useReportStore } from '../../report/store';
import { runButtonAction } from '../../app/navigation';
import { openComments } from '../../app/comments';
import { useUiStore } from '../../app/uiStore';
import type { BreakdownStep, ButtonOptions, ButtonStyle, VisualConfig } from '../../report/types';
import { tableSpec2c2 } from '../../visuals/dataTables2c2';
import { markedValues } from '../../visuals/marked';
import { CHART_VISUALS } from '../../visuals/registry';
import type { VisualQueries } from '../../visuals/query';
import { useModelStore } from '../../model/store';
import { autoTitle, useChartEnv } from '../../visuals/chartEnv';
import { useFitBlock } from '../../visuals/useFitBlock';
import { useLiveText } from './useLiveText';
import { selectionKey, type PointKey, type VisualBodyProps } from '../../visuals/common';
import { INK_SLOT } from '../../visuals/theme';
import { MatrixVisual } from '../../visuals/MatrixVisual';
import { SlicerVisual } from '../../visuals/SlicerVisual';
import { TableVisual } from '../../visuals/TableVisual';
import { ChangesVisual } from '../../visuals/ChangesVisual';
import { CalendarVisual } from '../../visuals/CalendarVisual';
import { DotsVisual } from '../../visuals/DotsVisual';
import { LinesVisual } from '../../visuals/LinesVisual';
import { ProcessVisual } from '../../visuals/ProcessVisual';
import { ReadingVisual } from '../../visuals/ReadingVisual';
import { BoardVisual } from '../../visuals/BoardVisual';
import { FlowVisual } from '../../visuals/FlowVisual';
import { PyramidVisual } from '../../visuals/PyramidVisual';
import { WalkVisual } from '../../visuals/WalkVisual';
import { TimelineVisual } from '../../visuals/TimelineVisual';
import { part } from '../../app/part';
import { usePublishStore } from '../../app/publish';
import { asTouch, clickHint } from '../reader/clickHint';
import { phoneRoom } from '../reader/phone';

// Visual berbasis ECharts dimuat malas: pustaka ECharts dan jenis grafiknya baru diunduh saat visual
// pertama yang membutuhkannya tampil, sehingga bundel utama mengecil. Tabel, matriks, dan slicer
// tetap dimuat langsung (ringan dan tanpa ECharts).
const CardVisual = later(() => import('../../visuals/CardVisual'), (m) => m.CardVisual);
const KpiVisual = later(() => import('../../visuals/CardVisual'), (m) => m.KpiVisual);
const CartesianVisual = later(() => import('../../visuals/CartesianVisual'), (m) => m.CartesianVisual);
const PieVisual = later(() => import('../../visuals/PieVisual'), (m) => m.PieVisual);
const ScatterVisual = later(() => import('../../visuals/ScatterVisual'), (m) => m.ScatterVisual);
const WaterfallVisual = later(() => import('../../visuals/WaterfallVisual'), (m) => m.WaterfallVisual);
const FunnelVisual = later(() => import('../../visuals/FunnelVisual'), (m) => m.FunnelVisual);
const GaugeVisual = later(() => import('../../visuals/GaugeVisual'), (m) => m.GaugeVisual);
const TreemapVisual = later(() => import('../../visuals/TreemapVisual'), (m) => m.TreemapVisual);
const HeatmapVisual = later(() => import('../../visuals/HeatmapVisual'), (m) => m.HeatmapVisual);
const MapVisual = later(() => import('../../visuals/MapVisual'), (m) => m.MapVisual);
// Visual analisis lanjutan (Sub-fase 4A) digambar tanpa ECharts, tetapi memuat pustaka uji statistik.
const CompareVisual = later(() => import('../../visuals/CompareVisual'), (m) => m.CompareVisual);
const DriversVisual = later(() => import('../../visuals/DriversVisual'), (m) => m.DriversVisual);
const BreakdownVisual = later(() => import('../../visuals/BreakdownVisual'), (m) => m.BreakdownVisual);
const GroupsVisual = later(() => import('../../visuals/GroupsVisual'), (m) => m.GroupsVisual);
const CohortVisual = later(() => import('../../visuals/CohortVisual'), (m) => m.CohortVisual);
const MultiplesVisual = later(() => import('../../visuals/MultiplesVisual'), (m) => m.MultiplesVisual);
const ParameterVisual = later(() => import('../../visuals/ParameterVisual'), (m) => m.ParameterVisual);
const SensitivityVisual = later(() => import('../../visuals/SensitivityVisual'), (m) => m.SensitivityVisual);
const InsightVisual = later(() => import('../../visuals/InsightVisual'), (m) => m.InsightVisual);

/** Kode gambar yang dimuat belakangan, menurut jenis visualnya. */
const PARTS: Partial<Record<VisualConfig['type'], { load(): Promise<unknown> }>> = {
  card: CardVisual,
  kpi: KpiVisual,
  bar: CartesianVisual,
  column: CartesianVisual,
  line: CartesianVisual,
  area: CartesianVisual,
  pie: PieVisual,
  scatter: ScatterVisual,
  waterfall: WaterfallVisual,
  funnel: FunnelVisual,
  gauge: GaugeVisual,
  treemap: TreemapVisual,
  heatmap: HeatmapVisual,
  map: MapVisual,
  compare: CompareVisual,
  drivers: DriversVisual,
  breakdown: BreakdownVisual,
  groups: GroupsVisual,
  cohort: CohortVisual,
  multiples: MultiplesVisual,
  parameter: ParameterVisual,
  sensitivity: SensitivityVisual,
  insight: InsightVisual,
};

/** Mengambil kode gambar sebelum halamannya dibuka, sehingga pindah halaman tidak menunggu jaringan. */
export const loadVisuals = (types: Array<VisualConfig['type']>) => Promise.allSettled([...new Set(types)].map((type) => PARTS[type]?.load()));
import { useVisualData } from '../../visuals/useVisualData';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { later } from '../common/later';
import { Icon } from '../common/Icon';
import { Menu } from '../common/Menu';
import { describeError, describeEngineError } from '../errors';

interface Props {
  visual: VisualConfig;
  pageId: string;
  selected: boolean;
  /** Banyaknya komentar pembaca tentang visual ini. */
  comments?: number;
  /** Halaman ponsel: satu kolom, dan tinggi visual mengikuti isinya. */
  phone?: boolean;
}

/** Navigasi keyboard bingkai visual: Enter memilih; panah memindah, Shift+panah mengubah ukuran, Delete menghapus. */
function useFrameKeys(visual: VisualConfig, pageId: string, selected: boolean) {
  const select = useReportStore((s) => s.select);
  const removeVisual = useReportStore((s) => s.removeVisual);
  const setLayouts = useReportStore((s) => s.setLayouts);
  const reading = useUiStore((s) => s.reportMode === 'read');
  return (e: KeyboardEvent<HTMLDivElement>) => {
    // Mode baca: visual tidak dapat dipilih, dipindah, atau dihapus.
    if (e.target !== e.currentTarget || reading) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(visual.id);
      return;
    }
    if (!selected) return;
    const l = visual.layout;
    const move = (dx: number, dy: number, dw: number, dh: number) => {
      e.preventDefault();
      const next = {
        i: visual.id,
        x: Math.max(0, Math.min(GRID_COLS - l.w - dw, l.x + dx)),
        y: Math.max(0, l.y + dy),
        w: Math.max(2, Math.min(GRID_COLS - l.x, l.w + dw)),
        h: Math.max(2, l.h + dh),
      };
      setLayouts(pageId, [next]);
    };
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeVisual(visual.id);
      return;
    }
    const deltas: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = deltas[e.key];
    if (!d) return;
    if (e.shiftKey) move(0, 0, d[0], d[1]);
    else move(d[0], d[1], 0, 0);
  };
}

/** Bingkai visual: judul, kontrol drill, menu, status data, dan pengalihan ke renderer per jenis. */
export const VisualFrame = memo(function VisualFrame(props: Props) {
  if (props.visual.type === 'button') return <ButtonFrame {...props} />;
  if (props.visual.type === 'text') return <TextFrame {...props} />;
  return <DataVisualFrame {...props} />;
});

const BUTTON_STYLE: Record<ButtonStyle, string> = {
  primary: 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)] hover:brightness-110',
  secondary: 'border-[var(--border-strong)] bg-[var(--surface-2)] text-[var(--text-primary)] hover:bg-[var(--hover)]',
  outline: 'border-[var(--accent)] bg-[var(--surface)] text-[var(--accent-text)] hover:bg-[var(--selected)]',
  ghost: 'border-transparent bg-transparent text-[var(--accent-text)] hover:bg-[var(--hover)]',
};

const DEFAULT_BUTTON: ButtonOptions = { label: '', icon: 'none', style: 'primary', action: { kind: 'none' } };

/** Elemen kanvas "Tombol": aksi pindah halaman, terapkan bookmark, kembali, atau hapus filter. */
function ButtonFrame({ visual, pageId, selected, phone }: Props) {
  const t = useT();
  const reading = useUiStore((s) => s.reportMode === 'read');
  const select = useReportStore((s) => s.select);
  const removeVisual = useReportStore((s) => s.removeVisual);
  const duplicateVisual = useReportStore((s) => s.duplicateVisual);
  const onKeyDown = useFrameKeys(visual, pageId, selected);
  const opts = { ...DEFAULT_BUTTON, ...visual.options.button };
  const action = opts.action;
  const targetName = useReportStore((s) =>
    action.kind === 'page' ? (s.pages.find((p) => p.id === action.pageId)?.name ?? null) : action.kind === 'bookmark' ? (s.bookmarks.find((b) => b.id === action.bookmarkId)?.name ?? null) : '',
  );
  const missing = targetName === null;
  const auto =
    action.kind === 'page' || action.kind === 'bookmark'
      ? missing
        ? t(action.kind === 'page' ? 'btn.missing.page' : 'btn.missing.bookmark')
        : t(`btn.tip.${action.kind}`, { name: targetName })
      : t(`btn.tip.${action.kind}`);
  const tooltip = opts.tooltip?.trim() || auto;
  const label = opts.label.trim() || (opts.icon === 'none' ? t('btn.defaultLabel') : '');
  // Mode edit: klik memilih tombol agar dapat diatur; Ctrl/Cmd+klik (atau Ctrl/Cmd+Enter) menjalankan aksinya.
  const title = reading ? tooltip : `${tooltip} · ${t('btn.editHint')}`;
  const activate = (modifier: boolean) => {
    if (reading || modifier) runButtonAction(action);
    else select(visual.id);
  };
  const describe = [label && tooltip !== label ? tooltip : '', reading ? '' : t('btn.editHint')].filter(Boolean).join('. ');
  return (
    <div
      className={`group flex h-full flex-col overflow-hidden rounded-[10px] border outline-none ${
        selected ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40' : reading ? 'border-transparent' : 'border-transparent hover:border-dashed hover:border-[var(--border-strong)]'
      }`}
      tabIndex={reading ? -1 : 0}
      role="group"
      aria-label={`${t('vt.button')}: ${label || tooltip}`}
      aria-describedby={selected ? 'canvas-keyboard-hint' : undefined}
      onMouseDown={() => !reading && !selected && select(visual.id)}
      onKeyDown={(e) => onKeyDown(e)}
      data-testid="visual-button"
      data-visual-id={visual.id}
      data-mode={reading ? 'read' : 'edit'}
    >
      <div
        className={`visual-drag-handle flex h-6 shrink-0 cursor-move items-center justify-end gap-0.5 px-1 ${phone ? 'hidden' : reading ? 'invisible' : selected ? 'opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'}`}
        data-export-ignore="true"
      >
        <Icon name="grip" size={14} className="mr-auto text-[var(--text-muted)]" />
        <div className="no-drag">
          <Menu
            label={t('visual.menu', { name: label || tooltip })}
            align="right"
            triggerClassName="icon-btn h-5 w-5"
            trigger={<Icon name="more" size={14} />}
            items={[
              { label: t('visual.duplicate'), onSelect: () => duplicateVisual(visual.id), icon: <Icon name="copy" size={15} /> },
              { label: t('visual.delete'), onSelect: () => removeVisual(visual.id), danger: true, icon: <Icon name="trash" size={15} /> },
            ]}
          />
        </div>
      </div>
      <div className={`no-drag min-h-0 flex-1 ${phone ? '' : 'px-1 pb-1'}`}>
        <button
          type="button"
          className={`inline-flex h-full w-full items-center justify-center gap-1.5 rounded-md border px-2 text-sm font-medium transition-colors ${BUTTON_STYLE[opts.style]} ${missing ? 'opacity-70' : ''}`}
          title={title}
          aria-label={label ? undefined : tooltip}
          aria-describedby={describe ? `${visual.id}-tip` : undefined}
          onClick={(e) => activate(e.ctrlKey || e.metaKey)}
          onKeyDown={(e) => {
            // Enter/Spasi memicu klik bawaan; Ctrl/Cmd+Enter menjalankan aksi di mode edit.
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              e.stopPropagation();
              activate(true);
            }
          }}
          data-testid="nav-button"
          data-action={action.kind}
        >
          {missing && <Icon name="alert" size={15} />}
          {opts.icon !== 'none' && <Icon name={opts.icon} size={16} />}
          {label && <span className="truncate">{label}</span>}
        </button>
        {describe && (
          <span id={`${visual.id}-tip`} className="sr-only">
            {describe}
          </span>
        )}
      </div>
    </div>
  );
}

/** Elemen kanvas "Teks": kepala dan paragraf. Isi disunting di panel Visualisasi. */
function TextFrame({ visual, pageId, selected }: Props) {
  const t = useT();
  const reading = useUiStore((s) => s.reportMode === 'read');
  const select = useReportStore((s) => s.select);
  const removeVisual = useReportStore((s) => s.removeVisual);
  const onKeyDown = useFrameKeys(visual, pageId, selected);
  const written = visual.options.text ?? {};
  const live = useLiveText(visual, [written.heading, written.body]);
  const [heading, body] = [live(written.heading ?? ''), live(written.body ?? '')];
  const fit = useFitBlock(`${heading}\n${body}\n${reading}`);
  return (
    <div
      ref={fit.box}
      className={`group relative h-full overflow-hidden outline-none ${reading ? '' : `visual-drag-handle cursor-move rounded-[10px] border bg-[var(--surface)] p-3 ${selected ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40' : 'border-dashed border-[var(--border-strong)]'}`}`}
      tabIndex={reading ? undefined : 0}
      role="group"
      aria-label={heading || t('vt.text')}
      onMouseDown={() => !reading && !selected && select(visual.id)}
      onKeyDown={onKeyDown}
      data-testid="visual-text"
      data-visual-id={visual.id}
    >
      <div ref={fit.body} className="reader-text">
        <h2>{heading || (reading ? '' : t('vt.text'))}</h2>
        {body
          .split(/\n{2,}/)
          .filter(Boolean)
          .map((p) => (
            <p key={p}>{p}</p>
          ))}
      </div>
      {!reading && selected && (
        <button type="button" className="icon-btn no-drag absolute top-1 right-1" onClick={() => removeVisual(visual.id)} aria-label={t('visual.delete')} title={t('visual.delete')}>
          <Icon name="trash" size={15} />
        </button>
      )}
    </div>
  );
}

function DataVisualFrame({ visual, pageId, selected, comments, phone }: Props) {
  const t = useT();
  const reader = usePublishStore((s) => s.status === 'ready');
  const base = useChartEnv();
  const slots = visual.options.slots;
  // Warna pilihan pengguna: palet disusun ulang, sehingga semua visual memakainya tanpa kode tambahan.
  const env = useMemo(() => (slots?.length ? { ...base, palette: [...slots.map((i) => (i === INK_SLOT ? base.tokens.ink : base.palette[i]) ?? base.palette[0]!), ...base.palette.filter((_, i) => !slots.includes(i))] } : base), [base, slots]);
  const reading = useUiStore((s) => s.reportMode === 'read');
  const [tableSort, setTableSort] = useState<SortSpec | null>(null);
  const [showData, setShowData] = useState(false);
  // Periode yang dijelaskan visual Insight (keadaan interaksi, tidak disimpan dan tidak masuk riwayat).
  const [insightFocus, setInsightFocus] = useState<Scalar[] | null>(null);
  // Uraian bertahap dan target: pembaca mencoba tanpa menyimpan, penyusun laporan menyimpan pilihannya.
  const [tryPath, setTryPath] = useState<BreakdownStep[] | null>(null);
  const [tryGoal, setTryGoal] = useState<{ value: number | undefined } | null>(null);
  const updateOptions = useReportStore((s) => s.updateOptions);
  const runtime = useMemo(() => ({ tableSort, insightFocus, breakdown: tryPath }), [tableSort, insightFocus, tryPath]);
  const data = useVisualData(visual, runtime);
  const select = useReportStore((s) => s.select);
  const removeVisual = useReportStore((s) => s.removeVisual);
  const duplicateVisual = useReportStore((s) => s.duplicateVisual);
  const setCrossFilter = useReportStore((s) => s.setCrossFilter);
  const setDrill = useReportStore((s) => s.setDrill);
  const toggleDrillMode = useReportStore((s) => s.toggleDrillMode);
  const drillState = useReportStore((s) => s.drill[visual.id]);
  const drillMode = useReportStore((s) => s.drillMode[visual.id] ?? false);
  const crossFilter = useReportStore((s) => s.crossFilters[pageId] ?? null);
  const isSource = crossFilter?.sourceVisualId === visual.id;
  const crossFilteredByOther = crossFilter !== null && !isSource && visual.type !== 'slicer' && !visual.options.ignores?.includes(crossFilter.sourceVisualId);
  const selectedKeys = useMemo(() => (isSource ? new Set(crossFilter!.tuples.map((tp) => selectionKey(tp))) : null), [isSource, crossFilter]);

  const analysis = useMemo(
    () => ({
      path: tryPath ?? visual.options.breakdown ?? [{ by: 0 }],
      onPath: (steps: BreakdownStep[]) => (reading ? setTryPath(steps) : updateOptions(visual.id, { breakdown: steps })),
      goal: tryGoal ? tryGoal.value : visual.options.goal,
      onGoal: (value: number | undefined) => (reading ? setTryGoal({ value }) : updateOptions(visual.id, { goal: value })),
    }),
    [tryPath, tryGoal, visual.id, visual.options.breakdown, visual.options.goal, reading, updateOptions],
  );
  const onSet = useCallback(
    (field: PointKey['field'], values: Scalar[]) => {
      if (field.target) setCrossFilter(pageId, values.length ? { sourceVisualId: visual.id, tuples: values.map((v) => [v]), filters: [{ target: field.target, values }] } : null);
    },
    [setCrossFilter, pageId, visual.id],
  );

  const drill = effectiveDrill(visual, drillState);
  const levels = hierarchyFields(visual).length;
  const queries = data.status === 'ready' || data.status === 'loading' ? data.queries : null;
  const activeKey = queries?.hierarchy.length ? queries.hierarchy[drill.level] : undefined;
  const live = useLiveText(visual, [visual.title, visual.options.subtitle]);
  const title = live(visual.title?.trim() ?? '') || (queries ? autoTitle(visual, queries.fields, t, activeKey) : t(`vt.${visual.type}`));
  // Kartu & KPI sudah menampilkan nama measure di dalam isi; judul header hanya untuk judul kustom.
  const showTitle = !(visual.type === 'card' || visual.type === 'kpi') || !!visual.title?.trim();

  const onPoint = useCallback(
    (keys: PointKey[], multi: boolean) => {
      if (keys.length === 0 || visual.type === 'slicer' || visual.type === 'card' || visual.type === 'kpi' || visual.type === 'gauge') return;
      if (drillMode && canDrillDown(visual, drill) && levels > 0) {
        // Nilai level aktif (dan level induk bila titik membawanya, mis. treemap bertingkat).
        const next = drillDownPath(drill, levelAssignments(visual, keys.map((k) => ({ target: k.field.target, value: k.value }))));
        if (next) {
          setDrill(visual.id, next);
          return;
        }
      }
      const targets = keys.map((k) => k.field.target!).filter(Boolean);
      if (targets.length !== keys.length) return;
      setCrossFilter(pageId, toggleCrossFilter(crossFilter, visual.id, targets, keys.map((k) => k.value), multi));
    },
    [visual, drillMode, drill, levels, setDrill, setCrossFilter, pageId, crossFilter],
  );

  // Contoh di papan baca: visual yang ditunjuk mengeklik titiknya sendiri, sama seperti klik pembaca.
  useEffect(() => {
    if (!reader || data.status !== 'ready') return;
    const { queries: q, results } = data;
    const show = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== visual.id) return;
      void part(() => import('../reader/example')).then((m) => {
        const keys = m?.examplePoint(visual, q, results, env);
        if (keys) onPoint(keys, false);
      });
    };
    window.addEventListener('nusabi:example', show);
    return () => window.removeEventListener('nusabi:example', show);
  }, [reader, data, visual, env, onPoint]);

  const onKeyDown = useFrameKeys(visual, pageId, selected);

  const showChartControls = CHART_VISUALS.includes(visual.type);
  // Tempatnya sudah ada sebelum angkanya datang, sehingga judulnya tidak berpindah baris saat ajakannya muncul.
  const hint = reader && data.status !== 'error' && data.status !== 'needsFields' ? clickHint(visual) : null;

  return (
    <div
      className={`group relative flex h-full flex-col overflow-hidden bg-[var(--surface)] outline-none ${
        reader ? 'reader-frame' : `rounded-[10px] border shadow-sm ${selected ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40' : 'border-[var(--border)]'}`
      }`}
      tabIndex={0}
      role="group"
      aria-label={title}
      aria-describedby={selected ? 'canvas-keyboard-hint' : undefined}
      onMouseDown={() => !reading && !selected && select(visual.id)}
      onKeyDown={onKeyDown}
      data-testid={`visual-${visual.type}`}
      data-visual-id={visual.id}
      data-status={data.status}
      data-picked={isSource || undefined}
    >
      {/* Kartu tanpa judul: baris judulnya melayang, sehingga angkanya memakai seluruh tinggi kartu. */}
      <div className={`visual-drag-handle flex shrink-0 gap-1 ${reader ? 'reader-title items-start' : `h-8 items-center pr-1 pl-3 ${showTitle ? '' : 'absolute inset-x-0 top-0 z-10'} ${reading ? (showTitle ? '' : 'pointer-events-none [&_button]:pointer-events-auto') : 'cursor-move'}`}`}>
        {reader ? (
          <div className="min-w-0 flex-1">{showTitle && <h3>{title}</h3>}</div>
        ) : (
        <h3 className={`min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text-primary)] ${showTitle ? '' : 'sr-only'}`} title={title}>
          {title}
        </h3>
        )}
        {!reader && !showTitle && <div className="flex-1" />}
        {hint && (
          <span className={`click-hint ${'results' in data && data.results ? '' : 'invisible'}`} data-testid="click-hint" data-export-ignore="true">
            <span className="click-ring" aria-hidden="true" />
            {asTouch(t(hint))}
          </span>
        )}
        {!!comments && (
          <button type="button" className="reader-note no-drag" onClick={() => openComments(visual.id)} aria-label={t('comment.count', { n: comments })} title={t('comment.count', { n: comments })} data-export-ignore="true">
            <Icon name="comment" size={16} /> {comments}
          </button>
        )}
        {crossFilteredByOther && !reader && (
          <span className="no-drag text-[var(--accent-text)]" title={t('visual.crossFiltered')}>
            <Icon name="info" size={14} aria-label={t('visual.crossFiltered')} />
          </span>
        )}
        <div className="no-drag flex items-center gap-0.5 opacity-70 group-focus-within:opacity-100 group-hover:opacity-100" data-export-ignore="true">
          {isSource && (
            <button type="button" className="icon-btn clear-here" onClick={() => setCrossFilter(pageId, null)} aria-label={t('visual.clearSelection')} title={t('visual.clearSelection')}>
              <Icon name="x" size={15} />
            </button>
          )}
          {levels > 1 && (
            <>
              <button
                type="button"
                className="icon-btn"
                disabled={drill.level === 0}
                onClick={() => setDrill(visual.id, drillUp(drill))}
                aria-label={t('visual.drillUp')}
                title={t('visual.drillUp')}
              >
                <Icon name="arrowUp" size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-pressed={drillMode}
                onClick={() => toggleDrillMode(visual.id)}
                aria-label={t('visual.drillMode')}
                title={t('visual.drillMode')}
              >
                <Icon name="drill" size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={!canDrillDown(visual, drill)}
                onClick={() => setDrill(visual.id, nextLevel(drill))}
                aria-label={t('visual.nextLevel')}
                title={t('visual.nextLevel')}
              >
                <Icon name="drillAll" size={15} />
              </button>
            </>
          )}
          {showChartControls && data.status === 'ready' && (
            <button
              type="button"
              className="icon-btn"
              aria-pressed={showData}
              onClick={() => setShowData((v) => !v)}
              aria-label={showData ? t('visual.chartView') : t('visual.tableView')}
              title={showData ? t('visual.chartView') : t('visual.tableView')}
            >
              <Icon name={showData ? 'report' : 'vTable'} size={15} />
            </button>
          )}
          {!reading && (
            <Menu
              label={t('visual.menu', { name: title })}
              align="right"
              triggerClassName="icon-btn"
              trigger={<Icon name="more" size={16} />}
              items={[
                { label: t('visual.duplicate'), onSelect: () => duplicateVisual(visual.id), icon: <Icon name="copy" size={15} /> },
                ...(queries && Object.keys(queries.plans).length ? [{ label: t('visual.sql'), onSelect: () => showSql(queries), icon: <Icon name="code" size={15} /> }] : []),
                { label: t('visual.delete'), onSelect: () => removeVisual(visual.id), danger: true, icon: <Icon name="trash" size={15} /> },
              ]}
            />
          )}
        </div>
      </div>
      {visual.options.subtitle &&
        (reader ? (
          <p className="reader-subtitle">{live(visual.options.subtitle)}</p>
        ) : (
          // Di kanvas tingginya tetap, jadi keterangannya paling banyak dua baris dan hanya bila grafiknya cukup tinggi.
          visual.layout.h >= 7 && (
            <p className="-mt-0.5 line-clamp-2 shrink-0 px-3 pb-1 text-xs leading-snug text-[var(--text-muted)]" title={live(visual.options.subtitle)}>
              {live(visual.options.subtitle)}
            </p>
          )
        ))}
      {levels > 1 && drill.level > 0 && queries && (
        <p className="px-3 text-xs text-[var(--text-muted)]">
          {t('visual.drillPath', {
            path: queries.hierarchy
              .slice(0, drill.level + 1)
              .map((f, i) => (i < drill.level && drill.path[i] ? env.keyText(f, drill.path[i]!.value) : env.fieldLabel(f)))
              .join(' › '),
          })}
        </p>
      )}
      <div className="no-drag relative min-h-0 flex-1" style={phone && showData ? { flex: 'none', height: 440 } : undefined}>
        {/* Galat render isi visual tidak menghapus bingkai: judul dan menu (hapus/duplikat) tetap tersedia. */}
        <ErrorBoundary scope="visual" label={title} resetKeys={[visual, data, showData]}>
          <VisualContent
            visual={visual}
            data={data}
            env={env}
            selectedKeys={selectedKeys}
            onPoint={onPoint}
            reading={reading}
            phone={phone}
            tableSort={tableSort}
            onTableSort={setTableSort}
            showData={showData}
            onInsightFocus={setInsightFocus}
            selectedTargets={isSource ? crossFilter!.filters.map((f) => f.target) : null}
            onSet={onSet}
            analysis={analysis}
          />
        </ErrorBoundary>
      </div>
    </div>
  );
}

/** Membuka SQL utama sebuah visual di tampilan SQL, dengan nama tabel yang dikenal pembaca. */
function showSql(queries: VisualQueries): void {
  const plan = queries.plans.main ?? Object.values(queries.plans)[0]!;
  void part(() => import('../../lab/sql')).then((m) => {
    if (!m) return;
    const ui = useUiStore.getState();
    ui.setLabSql(m.layoutSql(m.readableSql(plan.sql, useModelStore.getState().tables)));
    ui.setView('lab');
  });
}

/** Galat visual; galat mesin query diberi pengantar dan tanpa potongan SQL (T22). */
function describeVisualError(e: unknown, t: ReturnType<typeof useT>): string {
  const engine = e instanceof Error ? describeEngineError(e.message, t) : null;
  return engine ? t('engine.visualFailed', { message: engine }) : describeError(e, t);
}

function VisualContent({
  visual,
  data,
  env,
  selectedKeys,
  onPoint,
  tableSort,
  onTableSort,
  showData,
  onInsightFocus,
  selectedTargets,
  onSet,
  analysis,
  reading,
  phone,
}: {
  visual: VisualConfig;
  data: ReturnType<typeof useVisualData>;
  env: ReturnType<typeof useChartEnv>;
  selectedKeys: Set<string> | null;
  onPoint: VisualBodyProps['onPoint'];
  tableSort: SortSpec | null;
  onTableSort(s: SortSpec | null): void;
  showData: boolean;
  onInsightFocus(keys: Scalar[] | null): void;
  selectedTargets: VisualBodyProps['selectedTargets'];
  onSet: NonNullable<VisualBodyProps['onSet']>;
  analysis: { path: BreakdownStep[]; onPath(steps: BreakdownStep[]): void; goal: number | undefined; onGoal(v: number | undefined): void };
  reading: boolean;
  phone?: boolean;
}) {
  const t = env.t;
  if (data.status === 'needsFields') {
    return <p className="flex h-full items-center justify-center p-3 text-center text-sm text-[var(--text-muted)]">{t('visual.needsFields')}</p>;
  }
  if (data.status === 'error') {
    return (
      <p role="alert" className="m-2 rounded-md bg-[var(--danger-soft)] p-2 text-sm text-[var(--danger)]">
        {describeVisualError(data.error, t)}
      </p>
    );
  }
  // Selama angkanya dihitung dan selama kode gambarnya diambil, tempatnya sama tinggi: halamannya tidak naik turun.
  const spinner = (
    <div className="flex h-full items-center justify-center" aria-busy="true" style={phone ? { minHeight: phoneRoom(visual) } : undefined}>
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
      <span className="sr-only">{t('visual.loading')}</span>
    </div>
  );
  if (!data.results) return spinner;
  const props: VisualBodyProps = { visual, queries: data.queries, results: data.results, env, selectedKeys, selectedTargets, onPoint, onSet, derived: data.derived, reading, phone };
  const main = data.results.main;
  const empty = main && main.rows.length === 0 && !['card', 'kpi', 'slicer', 'gauge', 'insight'].includes(visual.type);
  let body;
  if (empty) body = <p className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">{t('visual.noData')}</p>;
  else if (showData) body = <DataTableView {...props} />;
  else {
    switch (visual.type) {
      case 'card':
        body = <CardVisual {...props} />;
        break;
      case 'kpi':
        body = <KpiVisual {...props} />;
        break;
      case 'bar':
      case 'column':
      case 'line':
      case 'area':
        body = <CartesianVisual {...props} />;
        break;
      case 'pie':
        body = <PieVisual {...props} />;
        break;
      case 'scatter':
        body = <ScatterVisual {...props} />;
        break;
      case 'table':
        body = <TableVisual {...props} sort={tableSort} onSort={onTableSort} />;
        break;
      case 'timeline':
        body = <TimelineVisual {...props} />;
        break;
      case 'changes':
        body = <ChangesVisual {...props} />;
        break;
      case 'lines':
        body = <LinesVisual {...props} />;
        break;
      case 'calendar':
        body = <CalendarVisual {...props} />;
        break;
      case 'dots':
        body = <DotsVisual {...props} />;
        break;
      case 'process':
        body = <ProcessVisual {...props} />;
        break;
      case 'reading':
        body = <ReadingVisual {...props} />;
        break;
      case 'walk':
        body = <WalkVisual {...props} />;
        break;
      case 'pyramid':
        body = <PyramidVisual {...props} />;
        break;
      case 'flow':
        body = <FlowVisual {...props} />;
        break;
      case 'board':
        body = <BoardVisual {...props} />;
        break;
      case 'matrix':
        body = <MatrixVisual {...props} />;
        break;
      case 'compare':
        body = <CompareVisual {...props} />;
        break;
      case 'drivers':
        body = <DriversVisual {...props} />;
        break;
      case 'breakdown':
        body = <BreakdownVisual {...props} path={analysis.path} onPath={analysis.onPath} />;
        break;
      case 'groups':
        body = <GroupsVisual {...props} />;
        break;
      case 'cohort':
        body = <CohortVisual {...props} />;
        break;
      case 'multiples':
        body = <MultiplesVisual {...props} />;
        break;
      case 'parameter':
        body = <ParameterVisual {...props} />;
        break;
      case 'sensitivity':
        body = <SensitivityVisual {...props} goal={analysis.goal} onGoal={analysis.onGoal} />;
        break;
      case 'slicer':
        body = <SlicerVisual {...props} />;
        break;
      case 'waterfall':
        body = <WaterfallVisual {...props} />;
        break;
      case 'funnel':
        body = <FunnelVisual {...props} />;
        break;
      case 'gauge':
        body = <GaugeVisual {...props} />;
        break;
      case 'treemap':
        body = <TreemapVisual {...props} />;
        break;
      case 'heatmap':
        body = <HeatmapVisual {...props} />;
        break;
      case 'map':
        body = <MapVisual {...props} />;
        break;
      case 'insight':
        body = <InsightVisual {...props} onFocus={onInsightFocus} />;
        break;
    }
  }
  return (
    <>
      <Suspense fallback={spinner}>{body}</Suspense>
      {data.status === 'loading' && <div className="pointer-events-none absolute top-0 right-0 left-0 h-0.5 animate-pulse bg-[var(--accent)]" aria-hidden="true" />}
    </>
  );
}

/** Tampilan tabel alternatif untuk grafik (aksesibilitas dan verifikasi angka). */
function DataTableView(props: VisualBodyProps) {
  const geo = useReportStore((s) => s.geo);
  const spec = useMemo(
    () => tableSpec2c2(props.visual, props.queries, props.results, props.env, geo, props.derived),
    [props.visual, props.queries, props.results, props.env, geo, props.derived],
  );
  if (spec) {
    const { visual, env } = props;
    return (
      <div className="h-full overflow-auto text-sm" data-testid="visual-data-table">
        <table className="min-w-full">
          <caption className="sr-only">{env.t('visual.dataTableCaption', { name: visual.title ?? env.t(`vt.${visual.type}`) })}</caption>
          <thead className="sticky top-0 bg-[var(--surface)] text-left text-[var(--text-secondary)]">
            <tr>
              {spec.columns.map((c, i) => (
                <th key={i} scope="col" className={`border-b border-[var(--border-strong)] px-2 py-1 font-medium ${c.numeric ? 'text-right' : ''}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {spec.rows.map((r, ri) => (
              <tr key={ri} className="border-b border-[var(--border)]">
                {r.map((cell, i) => (
                  <td key={i} className={`px-2 py-1 ${spec.columns[i]?.numeric ? 'text-right tabular-nums' : ''}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {spec.sections?.map((sec, si) => (
          <table key={si} className="mt-3 min-w-full" data-testid={sec.testId}>
            <caption className="px-2 pb-1 text-left text-xs font-semibold text-[var(--text-secondary)]">{sec.caption}</caption>
            <thead className="text-left text-[var(--text-secondary)]">
              <tr>
                {sec.columns.map((c, i) => (
                  <th key={i} scope="col" className={`border-b border-[var(--border-strong)] px-2 py-1 font-medium ${c.numeric ? 'text-right' : ''}`}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sec.rows.map((r, ri) => (
                <tr key={ri} className="border-b border-[var(--border)]">
                  {r.map((cell, i) => (
                    <td key={i} className={`px-2 py-1 ${sec.columns[i]?.numeric ? 'text-right tabular-nums' : ''}`}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    );
  }
  return <GenericDataTable {...props} />;
}

function GenericDataTable({ visual, queries, results, env }: VisualBodyProps) {
  const main = results.main ?? results.axisTotals;
  if (!main) return null;
  const fields = [...queries.mainKeys, ...queries.mainMeasures];
  // Grafik yang menandai pilihan di grafik lain: angka pilihannya di samping angka semuanya.
  const marked = queries.mainKeys.length === 1 ? markedValues(results) : null;
  const measure = queries.mainMeasures[0]!;
  return (
    <div className="h-full overflow-auto text-sm">
      <table className="min-w-full">
        <caption className="sr-only">{env.t('visual.dataTableCaption', { name: visual.title ?? env.t(`vt.${visual.type}`) })}</caption>
        <thead className="sticky top-0 bg-[var(--surface)] text-left text-[var(--text-secondary)]">
          <tr>
            {fields.map((f, i) => (
              <Fragment key={i}>
                <th scope="col" className={`border-b border-[var(--border-strong)] px-2 py-1 font-medium ${f.role === 'measure' ? 'text-right' : ''}`}>
                  {env.fieldLabel(f)}
                </th>
                {marked && f === measure && (
                  <th scope="col" className="border-b border-[var(--border-strong)] px-2 py-1 text-right font-medium">
                    {env.t('mark.part')}
                  </th>
                )}
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {main.rows.slice(0, queries.limit ?? 1000).map((r, ri) => (
            <tr key={ri} className="border-b border-[var(--border)]">
              {fields.map((f, i) => (
                <Fragment key={i}>
                  <td className={`px-2 py-1 ${f.role === 'measure' ? 'text-right tabular-nums' : ''}`}>{f.role === 'key' ? env.keyText(f, r[i] ?? null) : env.valueText(f, r[i] ?? null)}</td>
                  {marked && f === measure && <td className="px-2 py-1 text-right tabular-nums">{env.valueText(measure, marked.get(selectionKey([r[0] ?? null])) ?? (measure.adds ? 0 : null))}</td>}
                </Fragment>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
