import { columnRefText, MeasureCompiler, type CompiledMeasure } from '../engine/measure/compiler';
import { addsUp } from '../engine/measure/additive';
import { MeasureError } from '../engine/measure/errors';
import type { ColumnFilter, FieldTarget } from '../model/filters';
import { QueryPlanner, type PlannedQuery, type SortSpec } from '../model/planner';
import type { DataType, DatePart, FormatSpec, ModelSnapshot } from '../model/types';
import { columnTarget, effectiveDrill, hierarchyFields } from '../report/filterContext';
import type { BreakdownStep, DrillState, FieldRef, ImplicitAgg, VisualConfig, WellId } from '../report/types';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { orderComparator, sortColumnFor } from '../model/sortBy';
import { fieldRefKey } from './conditionalFormat';
import { OTHERS_COUNT_LIMIT, othersConfig, othersFetch, othersSelectionFor, type OthersInfo } from './othersData';
import { treemapLevels } from './treemapData';
import { isNumericType, isTemporalType } from '../model/types';
import { robustOptions, type RobustOptions } from '../insights/stats';
import { ANOMALY_PLAN, insightPlans, MAX_DIMENSIONS, seriesPlan, type InsightQueryInfo } from '../insights/queries';
import type { ForecastInfo } from './forecastData';

/**
 * Menerjemahkan konfigurasi visual menjadi satu atau beberapa query bernama.
 * Total dan subtotal selalu dihitung ulang oleh engine (bukan dijumlah di JS) agar
 * measure non-aditif seperti DISTINCTCOUNT dan rata-rata tetap akurat.
 */

export interface ResolvedField {
  ref: FieldRef;
  /** Nama tampilan (sebelum terjemahan agregasi; lihat `labelParts`). */
  name: string;
  agg?: ImplicitAgg;
  datePart?: DatePart;
  role: 'key' | 'measure';
  target?: FieldTarget;
  dataType: DataType;
  format?: FormatSpec;
  /** Nilai setiap bagian berjumlah nilai keseluruhannya, sehingga sebuah bagian dapat disebut "dari semuanya". */
  adds?: boolean;
}

export interface VisualQueries {
  plans: Record<string, PlannedQuery>;
  fields: Partial<Record<WellId, ResolvedField[]>>;
  /** Field kunci dan measure yang dipakai query utama, sesuai urutan kolom hasil. */
  mainKeys: ResolvedField[];
  mainMeasures: ResolvedField[];
  drill: DrillState;
  hierarchy: ResolvedField[];
  limit?: number;
  /**
   * Measure dasar format kondisional yang tidak ada di `mainMeasures`. Nilainya diambil dari
   * query terpisah berawalan `cf:` dengan kunci yang sama (mis. `cf:main`, `cf:r2`), lalu
   * dicocokkan per kunci, sehingga baris visual tidak berubah karena format kondisional.
   */
  cfBasis: ResolvedField[];
  /** Kategori "Lainnya" (pai/donat, treemap) bila aktif. */
  others?: OthersInfo;
  /**
   * Query lanjutan yang bergantung pada hasil query utama (mis. nilai "Lainnya" atas kategori yang
   * tidak tampil). Dijalankan sesudah `plans`; hasilnya digabung ke hasil visual.
   */
  followUp?: (results: Record<string, QueryResult>) => Record<string, PlannedQuery>;
  /** Visual "Insight otomatis" (Sub-fase 3A). */
  insight?: InsightQueryInfo;
  /** Deteksi anomali garis/area (query `anomaly`), atau alasan tidak dijalankan. */
  anomaly?: AnomalyInfo;
  /** Peramalan garis/area (Sub-fase 3D): dihitung dari query utama sesudah query selesai. */
  forecast?: ForecastInfo;
  /** Uji beda dan Faktor yang membedakan: hasil berupa bagian (x dari n) atau rata-rata. */
  outcome?: OutcomeKind;
  /** Uraian bertahap: langkah yang dibuka, dan nama query setiap langkah. */
  steps?: BreakdownPlan[];
  /** Kepekaan: penggeser yang diuji beserta nilai yang dicoba. */
  tried?: TriedParameter[];
}

export type OutcomeKind = 'share' | 'average';

export interface BreakdownPlan {
  /** Faktor yang mungkin pada langkah ini dan query-nya; lebih dari satu bila faktor dipilih dari data. */
  options: Array<{ factor: number; plan: string }>;
  pick: 'given' | 'max' | 'min';
  value?: Scalar;
}

export interface TriedParameter {
  measureId: string;
  name: string;
  now: number;
  /** Nilai yang dicoba, urut naik; query ke-j bernama `p{i}:{j}`. */
  at: number[];
}

export interface AnomalyInfo {
  options: RobustOptions;
  /** `legend`: sumur Legenda terisi; `nonNumeric`: measure bukan angka. */
  unavailable?: 'legend' | 'nonNumeric';
}

/** Awalan nama query nilai dasar format kondisional. */
export const CF_PLAN_PREFIX = 'cf:';

/** Awalan query urutan nilai kunci (`order:{indeks kunci utama}`) untuk kolom yang diurutkan menurut kolom lain. */
export const ORDER_PLAN_PREFIX = 'order:';

/**
 * Pembanding nilai kunci utama ke-`index` untuk pengurutan di klien (legenda, kolom heatmap,
 * sumbu pai). Bila kolomnya diurutkan menurut kolom lain, urutan diambil dari query `order:{index}`;
 * selain itu urutan nilai bawaan (naik, BLANK di akhir).
 */
export function keyComparator(results: Record<string, QueryResult | undefined>, index: number): (a: Scalar, b: Scalar) => number {
  const res = results[`${ORDER_PLAN_PREFIX}${index}`];
  return orderComparator(res ? res.rows.map((r) => r[0] ?? null) : undefined);
}

/**
 * Nomor warna sebuah nilai legenda: posisinya pada urutan lengkap di model bila ada kolom pengurut,
 * selain itu posisinya di visual ini (`fallback`).
 */
export function colorRank(results: Record<string, QueryResult | undefined>, index: number): (value: Scalar, fallback: number) => number {
  const res = results[`${ORDER_PLAN_PREFIX}${index}`];
  const rank = new Map((res?.rows ?? []).map((r, i) => [r[0] ?? null, i]));
  return (value, fallback) => rank.get(value) ?? fallback;
}

export class VisualQueryError extends Error {
  constructor(
    readonly code: 'needsFields' | 'measureError' | 'missingField' | 'nonNumeric' | 'needsBase' | 'needsParameter' | 'needsDate',
    readonly measureName = '',
    readonly measureError?: MeasureError,
  ) {
    super(code);
    this.name = 'VisualQueryError';
  }
}

/** Sumur visual Linimasa dan Perubahan sesuai urutan kolom hasil query. */
export const TIMELINE_WELLS = [{ id: 'details', required: true }, { id: 'start', required: true }, { id: 'end', required: true }, { id: 'group' }, { id: 'legend' }, { id: 'tooltips' }] as Array<{ id: WellId; required?: boolean }>;
export const CHANGE_WELLS = [{ id: 'when', required: true }, { id: 'details', required: true }, { id: 'before', required: true }, { id: 'after', required: true }, { id: 'group' }, { id: 'size' }] as Array<{ id: WellId; required?: boolean }>;

const AGG_FN: Record<ImplicitAgg, string> = {
  sum: 'SUM',
  avg: 'AVERAGE',
  min: 'MIN',
  max: 'MAX',
  count: 'COUNT',
  distinctcount: 'DISTINCTCOUNT',
};

export interface RuntimeOptions {
  /** Urutan tabel yang dipilih pengguna lewat header kolom. */
  tableSort?: SortSpec | null;
  /** Visual Insight: kunci periode yang dijelaskan (tombol "Jelaskan"); kosong = periode terakhir. */
  insightFocus?: Scalar[] | null;
  /** Uraian bertahap: langkah yang dibuka pembaca; kosong = seperti tersimpan di laporan. */
  breakdown?: BreakdownStep[] | null;
}

export class VisualQueryBuilder {
  private readonly compiler: MeasureCompiler;
  private readonly planner: QueryPlanner;
  private readonly sums = new Map<string, boolean>();

  constructor(private readonly model: ModelSnapshot) {
    this.compiler = new MeasureCompiler(model);
    this.planner = new QueryPlanner(this.compiler.graph);
  }

  resolve(ref: FieldRef): ResolvedField {
    if (ref.kind === 'measure') {
      const m = this.model.measures.find((x) => x.id === ref.measureId);
      if (!m) throw new VisualQueryError('missingField');
      const adds = this.sums.get(m.id) ?? addsUp(m.expression, this.model.measures);
      this.sums.set(m.id, adds);
      return { ref, name: m.name, role: 'measure', dataType: 'decimal', format: m.format, adds };
    }
    const table = this.model.tables.find((t) => t.id === ref.tableId);
    const col = table?.columns.find((c) => c.name === ref.column);
    if (!table || !col) throw new VisualQueryError('missingField');
    if (ref.kind === 'aggregate') {
      const counting = ref.agg === 'count' || ref.agg === 'distinctcount';
      return {
        ref,
        name: table.labels?.[col.name] ?? col.name,
        agg: ref.agg,
        role: 'measure',
        dataType: counting ? 'integer' : col.dataType,
        format: counting ? { kind: 'number', decimals: 0 } : { kind: 'auto' },
        adds: ref.agg === 'sum' || ref.agg === 'count',
      };
    }
    return {
      ref,
      name: table.labels?.[col.name] ?? col.name,
      datePart: ref.datePart,
      role: 'key',
      target: columnTarget(ref)!,
      dataType: ref.datePart ? 'integer' : col.dataType,
    };
  }

  compile(field: ResolvedField): CompiledMeasure {
    const ref = field.ref;
    try {
      if (ref.kind === 'measure') {
        const m = this.model.measures.find((x) => x.id === ref.measureId)!;
        const compiled = this.compiler.compileMeasure(m);
        field.dataType = compiled.type === 'text' ? 'text' : compiled.type === 'date' ? 'date' : compiled.type === 'boolean' ? 'boolean' : field.dataType;
        return compiled;
      }
      if (ref.kind === 'aggregate') {
        const table = this.model.tables.find((t) => t.id === ref.tableId)!;
        return this.compiler.compile(`${AGG_FN[ref.agg]}(${columnRefText(table.name, ref.column)})`);
      }
    } catch (e) {
      if (e instanceof MeasureError) throw new VisualQueryError('measureError', field.name, e);
      throw e;
    }
    throw new VisualQueryError('missingField');
  }

  compileExpression(expr: string): CompiledMeasure {
    return this.compiler.compile(expr);
  }

  plan(keys: ResolvedField[], measures: CompiledMeasure[], filters: ColumnFilter[], extra: { sort?: SortSpec[]; limit?: number; ordinal?: boolean } = {}): PlannedQuery {
    return this.planner.plan({ keys: keys.map((k) => k.target!), measures, filters, ...extra });
  }

  /** Beberapa measure tanpa pengelompokan: satu baris, satu kolom setiap measure (angka hidup di dalam teks). */
  numbers(measureIds: string[], filters: ColumnFilter[]): { plan: PlannedQuery; fields: ResolvedField[] } {
    const fields = measureIds.map((measureId) => this.resolve({ kind: 'measure', measureId }));
    return { plan: this.plan([], fields.map((f) => this.compile(f)), filters), fields };
  }

  /**
   * Field dasar format kondisional yang perlu dihitung terpisah. Measure yang hilang atau galat
   * dilewati; format yang memakainya dilaporkan di panel dan tidak diterapkan.
   */
  private cfBasisFields(visual: VisualConfig, mainMeasures: ResolvedField[]): Array<{ field: ResolvedField; compiled: CompiledMeasure }> {
    const seen = new Set(mainMeasures.map((m) => fieldRefKey(m.ref)));
    const out: Array<{ field: ResolvedField; compiled: CompiledMeasure }> = [];
    for (const cf of visual.conditionalFormats ?? []) {
      if (!cf.basis || cf.enabled === false) continue;
      const key = fieldRefKey(cf.basis);
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const field = this.resolve(cf.basis);
        if (field.role !== 'measure') continue;
        out.push({ field, compiled: this.compile(field) });
      } catch {
        // dilaporkan oleh bindFormats sebagai basisMissing
      }
    }
    return out;
  }

  build(visual: VisualConfig, filters: ColumnFilter[], drillState: DrillState | undefined, runtime: RuntimeOptions = {}): VisualQueries {
    const fields: Partial<Record<WellId, ResolvedField[]>> = {};
    for (const [well, refs] of Object.entries(visual.fields) as Array<[WellId, FieldRef[]]>) {
      fields[well] = refs.map((r) => this.resolve(r));
    }
    const list = (w: WellId) => fields[w] ?? [];
    const drill = effectiveDrill(visual, drillState);
    const hierarchy = hierarchyFields(visual).map((r) => this.resolve(r));
    const plans: Record<string, PlannedQuery> = {};
    const opts = visual.options;
    const need = (cond: boolean) => {
      if (!cond) throw new VisualQueryError('needsFields');
    };
    const sortSpec = (keyIndex: number): SortSpec[] => {
      switch (opts.sort) {
        case 'valueDesc':
          return [{ kind: 'measure', index: 0, dir: 'desc' }];
        case 'valueAsc':
          return [{ kind: 'measure', index: 0, dir: 'asc' }];
        case 'axisDesc':
          return [{ kind: 'key', index: keyIndex, dir: 'desc' }];
        default:
          return [{ kind: 'key', index: keyIndex, dir: 'asc' }];
      }
    };

    let mainKeys: ResolvedField[] = [];
    let mainMeasures: ResolvedField[] = [];
    let limit: number | undefined;
    let others: OthersInfo | undefined;
    let followUp: VisualQueries['followUp'];
    let insight: InsightQueryInfo | undefined;
    let anomaly: AnomalyInfo | undefined;
    let forecast: ForecastInfo | undefined;
    let outcome: OutcomeKind | undefined;
    let steps: BreakdownPlan[] | undefined;
    let tried: TriedParameter[] | undefined;
    /** Query nilai "Lainnya": measure atas kategori level teratas yang tidak tampil (dihitung engine). */
    const othersFollowUp = (info: OthersInfo, key: ResolvedField, measure: CompiledMeasure): VisualQueries['followUp'] => (results) => {
      const sel = othersSelectionFor(info, results);
      if (!sel.grouped) return {};
      const rest: ColumnFilter[] = [...filters, { target: key.target!, predicate: { kind: 'notIn', values: sel.shown } }];
      const out: Record<string, PlannedQuery> = { others: this.plan([], [measure], rest) };
      if (sel.more) out.othersCount = this.plan([key], [measure], rest, { limit: OTHERS_COUNT_LIMIT + 1 });
      return out;
    };
    /** Kunci setiap query yang mendukung format kondisional. */
    const cfKeys: Record<string, ResolvedField[]> = {};
    /** Batas baris query dasar format kondisional bila berbeda dari batas visual. */
    const cfLimits: Record<string, number> = {};

    switch (visual.type) {
      case 'card': {
        need(list('values').length > 0);
        mainMeasures = list('values').slice(0, 1);
        plans.main = this.plan([], mainMeasures.map((m) => this.compile(m)), filters);
        cfKeys.main = [];
        break;
      }
      case 'kpi': {
        need(list('values').length > 0);
        mainMeasures = [...list('values').slice(0, 1), ...list('target').slice(0, 1)];
        const compiled = mainMeasures.map((m) => this.compile(m));
        plans.main = this.plan([], compiled, filters);
        cfKeys.main = [];
        const trend = list('trend')[0];
        if (trend) {
          plans.trend = this.plan([trend], [compiled[0]!], filters, { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: 1000 });
        }
        break;
      }
      case 'bar':
      case 'column':
      case 'line':
      case 'area': {
        need(hierarchy.length > 0 && list('values').length > 0);
        const axis = hierarchy[drill.level]!;
        const legend = list('legend')[0];
        const values = legend ? list('values').slice(0, 1) : list('values');
        mainKeys = legend ? [axis, legend] : [axis];
        mainMeasures = [...values, ...list('tooltips')];
        const compiled = mainMeasures.map((m) => this.compile(m));
        limit = opts.maxCategories ?? 100;
        if (legend) {
          // Urutan & pembatasan kategori dihitung di klien dari total per kategori.
          plans.main = this.plan(mainKeys, compiled, filters, { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: 50_000 });
          // Total per kategori dihitung engine agar pengurutan tetap benar untuk measure non-aditif.
          plans.axisTotals = this.plan([axis], [compiled[0]!], filters, { sort: sortSpec(0), limit: limit + 1 });
          cfLimits.main = 50_000;
        } else {
          plans.main = this.plan(mainKeys, compiled, filters, { sort: sortSpec(0), limit: limit + 1 });
        }
        // Format kondisional grafik: nilai dasar per titik (kunci sama dengan query utama).
        cfKeys.main = mainKeys;
        // Deteksi anomali (garis/area): measure pertama menurut urutan sumbu, apa pun urutan tampilan.
        if ((visual.type === 'line' || visual.type === 'area') && opts.anomaly?.enabled) {
          // Pola mingguan hanya berarti bila sumbunya benar-benar hari.
          const options = robustOptions({ ...opts.anomaly, weekday: opts.anomaly.weekday && isTemporalType(axis.dataType) && !axis.datePart });
          if (legend) anomaly = { options, unavailable: 'legend' };
          else if (!isNumericType(values[0]!.dataType)) anomaly = { options, unavailable: 'nonNumeric' };
          else {
            anomaly = { options };
            plans[ANOMALY_PLAN] = seriesPlan(this, [axis], compiled[0]!, filters, options);
          }
        }
        // Peramalan (garis/area): deret query utama, sehingga kategori ramalan menyambung kategori grafik.
        if ((visual.type === 'line' || visual.type === 'area') && opts.forecast?.enabled) {
          const options = opts.forecast;
          const sortOk = opts.sort === undefined || opts.sort === 'axisAsc';
          if (legend) forecast = { options, unavailable: 'legend' };
          else if (!isNumericType(values[0]!.dataType)) forecast = { options, unavailable: 'nonNumeric' };
          else if (visual.type === 'area' && opts.stacking === 'percent') forecast = { options, unavailable: 'percent' };
          else if (axis.datePart && axis.datePart !== 'year') forecast = { options, unavailable: 'datePart' };
          else if (!sortOk) forecast = { options, unavailable: 'sort' };
          else forecast = { options };
        }
        break;
      }
      case 'insight': {
        need(list('values').length > 0);
        const measure = list('values')[0]!;
        const compiled = this.compile(measure);
        if (!isNumericType(measure.dataType)) throw new VisualQueryError('nonNumeric', measure.name);
        mainMeasures = [measure];
        const built = insightPlans(this, visual, measure, compiled, list('category').slice(0, MAX_DIMENSIONS), filters, runtime.insightFocus ?? null);
        Object.assign(plans, built.plans);
        insight = built.info;
        mainKeys = built.info.time?.keys ?? [];
        followUp = built.followUp;
        break;
      }
      case 'pie': {
        need(hierarchy.length > 0 && list('values').length > 0);
        mainKeys = [hierarchy[drill.level]!];
        mainMeasures = [...list('values').slice(0, 1), ...list('tooltips')];
        const compiled = mainMeasures.map((m) => this.compile(m));
        const oc = othersConfig(opts.others);
        if (oc) {
          // Peringkat menurut nilai (seri menurut kunci); urutan tampilan irisan diatur renderer.
          limit = othersFetch(oc);
          others = { config: oc, source: 'main', fetch: limit };
          plans.main = this.plan(mainKeys, compiled, filters, {
            sort: [
              { kind: 'measure', index: 0, dir: 'desc' },
              { kind: 'key', index: 0, dir: 'asc' },
            ],
            limit: limit + 1,
          });
          plans.total = this.plan([], [compiled[0]!], filters);
          followUp = othersFollowUp(others, mainKeys[0]!, compiled[0]!);
        } else {
          limit = opts.maxCategories ?? 8;
          plans.main = this.plan(mainKeys, compiled, filters, { sort: sortSpec(0), limit: limit + 1 });
        }
        break;
      }
      case 'scatter': {
        need(list('details').length > 0 && list('x').length > 0 && list('y').length > 0);
        mainKeys = [list('details')[0]!, ...list('legend').slice(0, 1)];
        mainMeasures = [list('x')[0]!, list('y')[0]!, ...list('size').slice(0, 1), ...list('tooltips')];
        limit = opts.maxCategories ?? 2000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        cfKeys.main = mainKeys;
        break;
      }
      case 'table': {
        need(list('columns').length + list('values').length > 0);
        mainKeys = list('columns');
        mainMeasures = list('values');
        const compiled = mainMeasures.map((m) => this.compile(m));
        limit = 5000;
        const own = opts.tableSort && opts.tableSort.index < (opts.tableSort.kind === 'key' ? mainKeys : compiled).length ? opts.tableSort : null;
        const sort = runtime.tableSort ? [runtime.tableSort] : own ? [own] : opts.sort === 'valueDesc' && compiled.length ? [{ kind: 'measure' as const, index: 0, dir: 'desc' as const }] : [];
        plans.main = this.plan(mainKeys, compiled, filters, { sort, limit: limit + 1 });
        cfKeys.main = mainKeys;
        if (opts.totals !== false && compiled.length && mainKeys.length) {
          plans.total = this.plan([], compiled, filters);
          cfKeys.total = [];
        }
        break;
      }
      case 'timeline':
      case 'changes': {
        // Satu baris per kombinasi kolom; urutan sumur menentukan urutan kolom hasil (lihat rowReader).
        const order = visual.type === 'timeline' ? TIMELINE_WELLS : CHANGE_WELLS;
        need(order.filter((w) => w.required).every((w) => list(w.id).length > 0));
        mainKeys = order.flatMap((w) => list(w.id));
        limit = 2000;
        plans.main = this.plan(mainKeys, [], filters, { limit: limit + 1 });
        break;
      }
      case 'lines': {
        need(list('details').length > 0 && list('values').length > 0);
        mainKeys = [list('details')[0]!, ...list('group').slice(0, 1), ...list('legend').slice(0, 1)];
        mainMeasures = [list('values')[0]!, ...list('y').slice(0, 1), ...list('target').slice(0, 1)];
        limit = 2000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'calendar': {
        need(list('when').length > 0 && list('values').length > 0);
        mainKeys = [list('when')[0]!, ...list('legend').slice(0, 1)];
        mainMeasures = [list('values')[0]!, ...list('tooltips')];
        limit = 6000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: limit + 1 });
        break;
      }
      case 'dots': {
        need(list('legend').length > 0 && list('values').length > 0);
        mainKeys = [list('legend')[0]!, ...list('group').slice(0, 1)];
        mainMeasures = [list('values')[0]!];
        limit = 2000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'process': {
        need(list('start').length > 0 && list('end').length > 0 && list('values').length > 0);
        mainKeys = [list('start')[0]!, list('end')[0]!, ...list('legend').slice(0, 1)];
        mainMeasures = [list('values')[0]!, ...list('tooltips')];
        limit = 400;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'reading': {
        need(list('axis').length > 0 && list('values').length > 0);
        mainKeys = [list('axis')[0]!];
        mainMeasures = [list('values')[0]!];
        limit = 5000;
        const compiled = [this.compile(mainMeasures[0]!)];
        plans.main = this.plan(mainKeys, compiled, filters, { sort: [{ kind: 'measure', index: 0, dir: 'desc' }], limit: limit + 1 });
        plans.total = this.plan([], compiled, filters);
        break;
      }
      case 'walk': {
        need(list('axis').length > 0 && list('values').length > 0);
        mainKeys = [list('axis')[0]!, ...list('legend').slice(0, 1)];
        mainMeasures = [list('values')[0]!];
        limit = 40;
        plans.main = this.plan(mainKeys, [this.compile(mainMeasures[0]!)], filters, { limit: limit + 1 });
        break;
      }
      case 'pyramid': {
        need(list('axis').length > 0 && list('values').length > 0 && list('y').length > 0);
        mainKeys = [list('axis')[0]!];
        mainMeasures = [list('values')[0]!, list('y')[0]!];
        limit = 60;
        const compiled = mainMeasures.map((m) => this.compile(m));
        plans.main = this.plan(mainKeys, compiled, filters, { limit: limit + 1 });
        plans.total = this.plan([], compiled, filters);
        break;
      }
      case 'flow': {
        need(list('start').length > 0 && list('end').length > 0 && list('values').length > 0);
        mainKeys = [list('start')[0]!, list('end')[0]!];
        mainMeasures = [list('values')[0]!];
        limit = 2000;
        plans.main = this.plan(mainKeys, [this.compile(mainMeasures[0]!)], filters, { sort: [{ kind: 'measure', index: 0, dir: 'desc' }], limit: limit + 1 });
        break;
      }
      case 'board': {
        need(list('rows').length > 0 && list('columns').length > 0 && list('values').length > 0);
        mainKeys = [list('rows')[0]!, list('columns')[0]!, ...list('legend').slice(0, 1)];
        mainMeasures = [list('values')[0]!, ...list('tooltips')];
        limit = 6000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'compare': {
        need(list('group').length > 0 && list('values').length > 0);
        const measured = this.outcome(list('values')[0]!, list('size')[0]);
        outcome = measured.kind;
        mainKeys = [list('group')[0]!];
        mainMeasures = measured.fields;
        limit = 24;
        plans.main = this.plan(mainKeys, measured.compiled, filters, { limit: limit + 1 });
        break;
      }
      case 'drivers': {
        need(list('category').length > 0 && list('values').length > 0);
        const measured = this.outcome(list('values')[0]!, list('size')[0]);
        outcome = measured.kind;
        mainKeys = list('category');
        mainMeasures = measured.fields;
        limit = 400;
        plans.total = this.plan([], measured.compiled, filters);
        mainKeys.forEach((k, i) => (plans[`f${i}`] = this.plan([k], measured.compiled, filters, { sort: [{ kind: 'measure', index: measured.compiled.length - 1, dir: 'desc' }], limit })));
        // Gabungan beberapa faktor: jumlah per kombinasi, dasar pohon keputusan.
        if (outcome === 'share' && mainKeys.length > 1) plans.combo = this.plan(mainKeys, measured.compiled, filters, { limit: 40_000 });
        break;
      }
      case 'breakdown': {
        need(list('category').length > 0 && list('values').length > 0);
        mainKeys = list('category');
        mainMeasures = [list('values')[0]!];
        limit = 200;
        const compiled = [this.compile(mainMeasures[0]!)];
        plans.total = this.plan([], compiled, filters);
        const path = runtime.breakdown ?? opts.breakdown ?? [{ by: 0 }];
        const used = new Set<number>();
        const inside = [...filters];
        steps = [];
        for (const [i, step] of path.entries()) {
          const free = mainKeys.map((_, k) => k).filter((k) => !used.has(k));
          const choices = typeof step.by === 'number' ? (free.includes(step.by) ? [step.by] : []) : free;
          if (!choices.length) break;
          const options = choices.map((factor) => {
            const plan = `s${i}:${factor}`;
            plans[plan] = this.plan([mainKeys[factor]!], compiled, inside, { sort: [{ kind: 'measure', index: 0, dir: step.by === 'min' ? 'asc' : 'desc' }], limit: limit! + 1 });
            return { factor, plan };
          });
          steps.push({ options, pick: typeof step.by === 'number' ? 'given' : step.by, ...(step.value !== undefined ? { value: step.value } : {}) });
          // Langkah berikutnya hanya mungkin bila faktor dan nilainya sudah pasti.
          if (typeof step.by !== 'number' || step.value === undefined) break;
          used.add(step.by);
          inside.push({ target: mainKeys[step.by]!.target!, predicate: { kind: 'in', values: [step.value] } });
        }
        break;
      }
      case 'groups': {
        need(list('details').length > 0 && list('values').length > 1);
        mainKeys = [list('details')[0]!];
        mainMeasures = list('values').slice(0, 6);
        limit = 5000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'cohort': {
        const [who, when, start, people] = [list('details')[0], list('when')[0], list('start')[0], list('values')[0]];
        // Dua bentuk data: satu baris per orang dan tanggal, atau sudah dijumlah menurut bulan mulai dan bulan pengamatan.
        need(!!when && (!!who || (!!start && !!people)));
        const months = (f: ResolvedField): ResolvedField[] => {
          const ref = f.ref;
          if (ref.kind !== 'column' || (f.dataType !== 'date' && f.dataType !== 'datetime' && !f.datePart)) throw new VisualQueryError('needsDate', f.name);
          return (['year', 'month'] as DatePart[]).map((datePart) => this.resolve({ kind: 'column', tableId: ref.tableId, column: ref.column, datePart }));
        };
        const summed = !!start && !!people;
        mainKeys = summed ? [...months(start), ...months(when!)] : [who!, ...months(when!)];
        mainMeasures = summed ? [people] : [];
        limit = 300_000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'multiples': {
        need(list('group').length > 0 && list('axis').length > 0 && list('values').length > 0);
        mainKeys = [list('group')[0]!, list('axis')[0]!];
        mainMeasures = list('values').slice(0, 2);
        limit = 30_000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { limit: limit + 1 });
        break;
      }
      case 'parameter': {
        need(list('values').length > 0);
        mainMeasures = [list('values')[0]!];
        if (!this.parameterOf(mainMeasures[0]!)) throw new VisualQueryError('needsParameter', mainMeasures[0]!.name);
        break;
      }
      case 'sensitivity': {
        need(list('values').length > 0);
        const result = list('values')[0]!;
        mainMeasures = [result];
        plans.total = this.plan([], [this.compile(result)], filters);
        const chosen = list('tooltips').length ? list('tooltips').map((f) => this.parameterOf(f)) : this.model.measures.filter((m) => m.parameter);
        const known = chosen.filter((m) => m !== undefined).slice(0, 8);
        if (!known.length) throw new VisualQueryError('needsParameter', result.name);
        tried = known.map((m, i) => {
          const { min, max } = m.parameter!;
          const at = Array.from({ length: SCENARIO_POINTS }, (_, j) => min + ((max - min) * j) / (SCENARIO_POINTS - 1));
          at.forEach((v, j) => (plans[`p${i}:${j}`] = this.withParameter(m.id, v).scenario(result.ref, filters)));
          return { measureId: m.id, name: m.name, now: Number(m.expression), at };
        });
        break;
      }
      case 'matrix': {
        const rows = list('rows');
        const cols = list('columns');
        need(rows.length > 0 && list('values').length > 0);
        mainKeys = [...rows, ...cols];
        mainMeasures = list('values');
        const compiled = mainMeasures.map((m) => this.compile(m));
        limit = 20_000;
        for (let p = 1; p <= rows.length; p++) {
          const prefix = rows.slice(0, p);
          plans[`r${p}`] = this.plan([...prefix, ...cols], compiled, filters, { limit: limit + 1 });
          cfKeys[`r${p}`] = [...prefix, ...cols];
          if (cols.length && opts.totals !== false) {
            plans[`r${p}t`] = this.plan(prefix, compiled, filters, { limit: limit + 1 });
            cfKeys[`r${p}t`] = prefix;
          }
        }
        if (opts.totals !== false) {
          if (cols.length) {
            plans.c = this.plan(cols, compiled, filters, { limit: limit + 1 });
            cfKeys.c = cols;
          }
          plans.g = this.plan([], compiled, filters);
          cfKeys.g = [];
        }
        // Daftar kolom matriks (kombinasi nilai) diambil dari query terpisah tanpa measure.
        if (cols.length) plans.colKeys = this.plan(cols, [], filters, { limit: 201 });
        break;
      }
      case 'waterfall': {
        need(hierarchy.length > 0 && list('values').length > 0);
        const category = hierarchy[drill.level]!;
        const group = list('group')[0];
        mainKeys = group ? [group, category] : [category];
        mainMeasures = [...list('values').slice(0, 1), ...list('tooltips')];
        const compiled = mainMeasures.map((m) => this.compile(m));
        limit = opts.maxCategories ?? 50;
        // Dengan grup: kategori diurutkan di dalam setiap grup (grup naik).
        const sort = group ? [{ kind: 'key' as const, index: 0, dir: 'asc' as const }, ...sortSpec(1)] : sortSpec(0);
        plans.main = this.plan(mainKeys, compiled, filters, { sort, limit: limit + 1 });
        // Total dan nilai grup dihitung engine (bukan dijumlah di klien).
        plans.total = this.plan([], [compiled[0]!], filters);
        if (group) plans.groupTotals = this.plan([group], [compiled[0]!], filters, { limit: limit + 1 });
        break;
      }
      case 'funnel': {
        need(hierarchy.length > 0 && list('values').length > 0);
        mainKeys = [hierarchy[drill.level]!];
        mainMeasures = [...list('values').slice(0, 1), ...list('tooltips')];
        limit = opts.maxCategories ?? 20;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { sort: sortSpec(0), limit: limit + 1 });
        break;
      }
      case 'gauge': {
        need(list('values').length > 0);
        mainMeasures = [...list('values').slice(0, 1), ...list('min').slice(0, 1), ...list('max').slice(0, 1), ...list('target').slice(0, 1)];
        plans.main = this.plan([], mainMeasures.map((m) => this.compile(m)), filters);
        break;
      }
      case 'treemap': {
        need(hierarchy.length > 0 && list('values').length > 0);
        // "Tampilkan level berikutnya" menampilkan level induk dan anak sekaligus (bertingkat).
        mainKeys = treemapLevels(drill.level, drill.path).map((i) => hierarchy[i]!);
        mainMeasures = [...list('values').slice(0, 1), ...list('tooltips')];
        const compiled = mainMeasures.map((m) => this.compile(m));
        limit = opts.maxCategories ?? 100;
        plans.main = this.plan(mainKeys, compiled, filters, { sort: [{ kind: 'measure', index: 0, dir: 'desc' }], limit: limit + 1 });
        // Nilai induk dari engine untuk tooltip (benar untuk measure non-aditif).
        for (let p = 1; p < mainKeys.length; p++) {
          plans[`parent${p}`] = this.plan(mainKeys.slice(0, p), [compiled[0]!], filters, { limit: 10_000 });
        }
        const oc = othersConfig(opts.others);
        if (oc) {
          // "Lainnya" pada level teratas yang tampil: peringkat dari baris utama (satu level) atau
          // dari nilai engine level induk (bertingkat).
          others = mainKeys.length > 1 ? { config: oc, source: 'parent1', fetch: limit, parentLimit: 10_000 } : { config: oc, source: 'main', fetch: limit };
          plans.total = this.plan([], [compiled[0]!], filters);
          followUp = othersFollowUp(others, mainKeys[0]!, compiled[0]!);
        }
        break;
      }
      case 'heatmap': {
        const column = list('columns')[0];
        need(hierarchy.length > 0 && !!column && list('values').length > 0);
        mainKeys = [hierarchy[drill.level]!, column!];
        mainMeasures = [...list('values').slice(0, 1), ...list('tooltips')];
        limit = 50_000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, {
          sort: [
            { kind: 'key', index: 0, dir: 'asc' },
            { kind: 'key', index: 1, dir: 'asc' },
          ],
          limit: limit + 1,
        });
        break;
      }
      case 'map': {
        need(list('location').length > 0 && list('values').length > 0);
        mainKeys = [list('location')[0]!];
        mainMeasures = [...list('values').slice(0, 1), ...list('tooltips')];
        limit = 5000;
        plans.main = this.plan(mainKeys, mainMeasures.map((m) => this.compile(m)), filters, { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: limit + 1 });
        break;
      }
      case 'slicer': {
        need(list('field').length > 0);
        const field = list('field')[0]!;
        mainKeys = [field];
        const mode = opts.slicerMode ?? 'list';
        if ((mode === 'dateRange' || mode === 'numberRange') && !field.datePart) {
          const table = this.model.tables.find((t) => t.id === field.target!.tableId)!;
          const ref = columnRefText(table.name, field.target!.column);
          plans.range = this.plan([], [this.compiler.compile(`MIN(${ref})`), this.compiler.compile(`MAX(${ref})`)], filters);
        } else {
          plans.main = this.plan([field], [], filters, { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: 1001 });
        }
        break;
      }
    }

    // Kunci yang diurutkan di klien: urutan nilainya diambil dari engine bila kolomnya punya kolom pengurut.
    // Tanpa filter, supaya posisi (dan warna) sebuah nilai tetap sama di setiap visual dan pada filter apa pun.
    const clientSorted: number[] = [];
    if (['bar', 'column', 'line', 'area', 'scatter', 'heatmap'].includes(visual.type) && mainKeys.length > 1) clientSorted.push(1);
    if (visual.type === 'pie' && others && (opts.sort === 'axisAsc' || opts.sort === 'axisDesc')) clientSorted.push(0);
    // Linimasa: urutan grup dan warna legenda mengikuti kolom pengurut.
    if (visual.type === 'lines' || visual.type === 'calendar') for (let i = 1; i < mainKeys.length; i++) clientSorted.push(i);
    if (['dots', 'process', 'walk', 'pyramid', 'flow', 'board', 'compare', 'multiples'].includes(visual.type)) for (let i = 0; i < mainKeys.length; i++) clientSorted.push(i);
    if (visual.type === 'timeline') for (const [i, k] of mainKeys.entries()) if (k === list('group')[0] || k === list('legend')[0]) clientSorted.push(i);
    for (const i of clientSorted) {
      const key = mainKeys[i];
      if (!key?.target || key.target.datePart) continue;
      const table = this.model.tables.find((t) => t.id === key.target!.tableId);
      if (!sortColumnFor(table, key.target.column)) continue;
      plans[`${ORDER_PLAN_PREFIX}${i}`] = this.plan([key], [], [], { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: 10_001 });
    }

    const basis = Object.keys(cfKeys).length ? this.cfBasisFields(visual, mainMeasures) : [];
    if (basis.length) {
      const compiled = basis.map((b) => b.compiled);
      for (const [name, keys] of Object.entries(cfKeys)) {
        plans[`${CF_PLAN_PREFIX}${name}`] = this.plan(keys, compiled, filters, keys.length ? { limit: cfLimits[name] ?? (limit ?? 0) + 1 } : {});
      }
    }
    return {
      plans,
      fields,
      mainKeys,
      mainMeasures,
      drill,
      hierarchy,
      limit,
      cfBasis: basis.map((b) => b.field),
      ...(others || insight ? { followUp } : {}),
      ...(others ? { others } : {}),
      ...(insight ? { insight } : {}),
      ...(anomaly ? { anomaly } : {}),
      ...(forecast ? { forecast } : {}),
      ...(outcome ? { outcome } : {}),
      ...(steps ? { steps } : {}),
      ...(tried ? { tried } : {}),
    };
  }

  /**
   * Hasil yang dapat diuji: bagian (jumlah kejadian dari jumlah semua, dua measure hitungan), atau rata-rata
   * sebuah kolom angka beserta simpangan baku dan banyaknya nilai.
   */
  private outcome(value: ResolvedField, base: ResolvedField | undefined): { kind: OutcomeKind; fields: ResolvedField[]; compiled: CompiledMeasure[] } {
    if (base) return { kind: 'share', fields: [value, base], compiled: [this.compile(value), this.compile(base)] };
    const ref = value.ref;
    if (ref.kind !== 'aggregate' || ref.agg !== 'avg') throw new VisualQueryError('needsBase', value.name);
    const col = columnRefText(this.model.tables.find((t) => t.id === ref.tableId)!.name, ref.column);
    return { kind: 'average', fields: [value], compiled: ['AVERAGE', 'STDEV.S', 'COUNT'].map((fn) => this.compiler.compile(`${fn}(${col})`)) };
  }

  /** Measure penggeser di balik sebuah field, bila memang penggeser. */
  parameterOf(field: ResolvedField) {
    const ref = field.ref;
    return ref.kind === 'measure' ? this.model.measures.find((m) => m.id === ref.measureId && m.parameter) : undefined;
  }

  /** Model yang sama dengan satu penggeser pada nilai lain. */
  private withParameter(measureId: string, value: number): VisualQueryBuilder {
    return new VisualQueryBuilder({ ...this.model, measures: this.model.measures.map((m) => (m.id === measureId ? { ...m, expression: String(value) } : m)) });
  }

  private scenario(ref: FieldRef, filters: ColumnFilter[]): PlannedQuery {
    return this.plan([], [this.compile(this.resolve(ref))], filters);
  }
}

/** Banyaknya nilai yang dicoba untuk setiap penggeser, dari terkecil sampai terbesar. */
export const SCENARIO_POINTS = 9;
