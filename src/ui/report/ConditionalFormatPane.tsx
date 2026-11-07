import { useId, useMemo, useState, type ReactNode } from 'react';
import { useLocale, useT, type MessageKey, type TFunction } from '../../i18n';
import { newId, useModelStore } from '../../model/store';
import { useReportStore } from '../../report/store';
import type {
  CfBound,
  CfColor,
  CfIcon,
  CfOperator,
  CfRule,
  CfScaleColor,
  ConditionalFormat,
  FieldRef,
  VisualConfig,
} from '../../report/types';
import { CfGlyph } from '../../visuals/CfDecor';
import { fieldLabel } from '../../visuals/chartEnv';
import {
  bindFormats,
  dataBarGeometry,
  DEFAULT_SCOPE,
  describeRule,
  fieldRefKey,
  GRADIENT_PRESETS,
  gradientStops,
  iconSetRules,
  ICON_SETS,
  newConditionalFormat,
  RULE_COLORS,
  RULE_MARKERS,
  type CfIssue,
} from '../../visuals/conditionalFormat';
import { formatNumber } from '../../visuals/format';
import { isChartCf } from '../../visuals/chartCf';
import type { ResolvedField } from '../../visuals/query';
import { CF_COLOR_NAMES, CF_COLORS, colorAlong } from '../../visuals/theme';
import { useQueryBuilder } from '../../visuals/useVisualData';
import { Icon } from '../common/Icon';

type UiKind = 'background' | 'font' | 'dataBar' | 'icons';

const OPS: CfOperator[] = ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between', 'contains', 'notContains', 'blank', 'notBlank'];
const ICONS: CfIcon[] = ['up', 'right', 'down', 'circle', 'diamond', 'square', 'triangle', 'check', 'warning', 'cross', 'star', 'flag'];

function uiKind(f: ConditionalFormat): UiKind {
  if (f.kind === 'dataBar' || f.kind === 'icons') return f.kind;
  return f.apply === 'font' ? 'font' : 'background';
}

interface Target {
  ref: FieldRef;
  field: ResolvedField;
  label: string;
}

/** Field yang dapat diformat: tabel = kolom dan nilai; matriks dan grafik = nilai (sebar: X, Y, ukuran); kartu/KPI = nilai pertama. */
function useTargets(visual: VisualConfig): Target[] {
  const builder = useQueryBuilder();
  const t = useT();
  return useMemo(() => {
    const refs: FieldRef[] =
      visual.type === 'table'
        ? [...(visual.fields.columns ?? []), ...(visual.fields.values ?? [])]
        : visual.type === 'matrix'
          ? (visual.fields.values ?? [])
          : visual.type === 'scatter'
            ? [...(visual.fields.x ?? []), ...(visual.fields.y ?? []), ...(visual.fields.size ?? [])]
            : isChartCf(visual.type)
              ? (visual.fields.values ?? [])
              : (visual.fields.values ?? []).slice(0, 1);
    const out: Target[] = [];
    for (const ref of refs) {
      try {
        const field = builder.resolve(ref);
        out.push({ ref, field, label: fieldLabel(field, t) });
      } catch {
        // field hilang dilaporkan di daftar format
      }
    }
    return out;
  }, [visual.type, visual.fields, builder, t]);
}

/** Masalah per format (target/dasar hilang, dasar bukan angka), memakai logika yang sama dengan renderer. */
function useIssues(visual: VisualConfig, targets: Target[]): Map<string, CfIssue['code']> {
  const builder = useQueryBuilder();
  return useMemo(() => {
    const keys = targets.filter((x) => x.field.role === 'key').map((x) => x.field);
    const measures = targets.filter((x) => x.field.role === 'measure').map((x) => x.field);
    const basis: ResolvedField[] = [];
    for (const f of visual.conditionalFormats ?? []) {
      if (!f.basis) continue;
      try {
        const field = builder.resolve(f.basis);
        builder.compile(field);
        basis.push(field);
      } catch {
        // dasar tidak valid
      }
    }
    const all = (visual.conditionalFormats ?? []).map((f) => ({ ...f, enabled: true }));
    const { issues } = bindFormats(all, { keys, measures, basis });
    return new Map(issues.map((i) => [i.format.id, i.code]));
  }, [visual.conditionalFormats, targets, builder]);
}

export function ConditionalFormatSection({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const setFormats = useReportStore((s) => s.setConditionalFormats);
  const formats = visual.conditionalFormats ?? [];
  const targets = useTargets(visual);
  const issues = useIssues(visual, targets);
  const [editing, setEditing] = useState<string | null>(null);
  const single = visual.type === 'card' || visual.type === 'kpi';
  const chart = isChartCf(visual.type);

  const save = (next: ConditionalFormat[]) => setFormats(visual.id, next);
  const update = (id: string, next: ConditionalFormat) => save(formats.map((f) => (f.id === id ? next : f)));
  const add = () => {
    const target = targets.find((x) => x.field.role === 'measure') ?? targets[0];
    if (!target) return;
    const f = newConditionalFormat(newId('cf'), target.ref, 'rules', single);
    save([...formats, f]);
    setEditing(f.id);
  };
  const targetLabel = (ref: FieldRef) => targets.find((x) => fieldRefKey(x.ref) === fieldRefKey(ref))?.label ?? '⚠';

  return (
    <section aria-labelledby={`cf-title-${visual.id}`} data-testid="cf-section">
      <h4 id={`cf-title-${visual.id}`} className="label mt-2">
        {t('cf.section')}
      </h4>
      {formats.length === 0 && <p className="mb-1 text-xs text-[var(--text-muted)]">{t('cf.none')}</p>}
      <ul className="space-y-1.5">
        {formats.map((f, i) => {
          const name = `${t(chart ? 'cf.kind.fill' : `cf.kind.${uiKind(f)}`)} · ${targetLabel(f.target)}`;
          const issue = issues.get(f.id);
          const open = editing === f.id;
          return (
            <li key={f.id} className="rounded-md border border-[var(--border)]" data-testid="cf-item">
              <div className="flex items-center gap-1 px-1.5 py-1 text-xs">
                <input
                  type="checkbox"
                  checked={f.enabled !== false}
                  onChange={(e) => update(f.id, { ...f, enabled: e.target.checked })}
                  aria-label={`${t('cf.enabled')}: ${name}`}
                />
                <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" aria-expanded={open} onClick={() => setEditing(open ? null : f.id)} title={t('cf.edit', { name })}>
                  {issue && <Icon name="alert" size={12} className="mr-1 inline text-[var(--danger)]" aria-label={t(`cf.issue.${issue}`)} />}
                  {name}
                </button>
                {i > 0 && (
                  <button
                    type="button"
                    className="icon-btn h-5 w-5"
                    aria-label={t('cf.moveUp', { name })}
                    onClick={() => save([...formats.slice(0, i - 1), f, formats[i - 1]!, ...formats.slice(i + 1)])}
                  >
                    <Icon name="arrowUp" size={12} />
                  </button>
                )}
                <button type="button" className="icon-btn h-5 w-5" aria-label={t('cf.delete', { name })} onClick={() => save(formats.filter((x) => x.id !== f.id))}>
                  <Icon name="trash" size={12} />
                </button>
              </div>
              {issue && <p className="px-2 pb-1 text-[11px] text-[var(--danger)]">{t(`cf.issue.${issue}`)}</p>}
              {open && (
                <div className="border-t border-[var(--border)] p-2">
                  <CfEditor format={f} visual={visual} targets={targets} single={single} chart={chart} onChange={(next) => update(f.id, next)} />
                  <button type="button" className="btn mt-2 h-7 w-full text-xs" onClick={() => setEditing(null)}>
                    {t('cf.done')}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn mt-1.5 h-7 w-full text-xs" onClick={add} disabled={targets.length === 0} data-testid="cf-add">
        <Icon name="plus" size={14} />
        {t('cf.add')}
      </button>
      {targets.length === 0 && <p className="mt-1 text-xs text-[var(--text-muted)]">{t('cf.noTarget')}</p>}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Editor satu format

function Field({ label, children, id }: { label: string; children: ReactNode; id?: string }) {
  return (
    <div className="space-y-0.5">
      <label className="label mb-0" htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

function CfEditor({
  format: f,
  visual,
  targets,
  single,
  chart,
  onChange,
}: {
  format: ConditionalFormat;
  visual: VisualConfig;
  targets: Target[];
  single: boolean;
  /** Grafik: hanya warna isi (aturan atau gradasi). */
  chart: boolean;
  onChange(next: ConditionalFormat): void;
}) {
  const t = useT();
  const uid = useId();
  const measures = useModelStore((s) => s.measures);
  const kind = uiKind(f);
  const target = targets.find((x) => fieldRefKey(x.ref) === fieldRefKey(f.target));
  const basisMeasure = f.basis?.kind === 'measure' ? measures.find((m) => m.id === (f.basis as { measureId: string }).measureId) : undefined;
  const basisIsPercent = f.basis ? basisMeasure?.format.kind === 'percent' : target?.field.format?.kind === 'percent';
  const basisIsText = !f.basis && target?.field.role === 'key' && !['integer', 'decimal'].includes(target.field.dataType);

  const setKind = (k: UiKind) => {
    if (k === kind) return;
    const keep = { basis: f.basis, scope: f.scope, enabled: f.enabled };
    if ((k === 'background' || k === 'font') && (kind === 'background' || kind === 'font')) {
      onChange({ ...f, apply: k });
      return;
    }
    const fresh = newConditionalFormat(f.id, f.target, k === 'background' || k === 'font' ? 'rules' : k, single);
    onChange({ ...fresh, ...keep, ...(k === 'font' ? { apply: 'font' as const } : {}) });
  };
  const setMode = (mode: 'rules' | 'gradient') => {
    if ((f.kind === 'gradient') === (mode === 'gradient')) return;
    const fresh = newConditionalFormat(f.id, f.target, mode, single);
    onChange({ ...fresh, basis: f.basis, scope: f.scope, enabled: f.enabled, apply: f.apply ?? 'background' });
  };

  return (
    <div className="space-y-2 text-xs" data-testid="cf-editor">
      <Field label={t('cf.target')} id={`${uid}-target`}>
        <select
          id={`${uid}-target`}
          className="input h-7 text-xs"
          value={fieldRefKey(f.target)}
          onChange={(e) => {
            const next = targets.find((x) => fieldRefKey(x.ref) === e.target.value);
            if (next) onChange({ ...f, target: next.ref });
          }}
        >
          {!target && <option value={fieldRefKey(f.target)}>⚠</option>}
          {targets.map((x) => (
            <option key={fieldRefKey(x.ref)} value={fieldRefKey(x.ref)}>
              {x.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('cf.kind')} id={`${uid}-kind`}>
        <select id={`${uid}-kind`} className="input h-7 text-xs" value={kind} onChange={(e) => setKind(e.target.value as UiKind)} data-testid="cf-kind">
          {(chart ? (['background'] as const) : (['background', 'font', 'dataBar', 'icons'] as const)).map((k) => (
            <option key={k} value={k}>
              {t(chart ? 'cf.kind.fill' : `cf.kind.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      {(kind === 'background' || kind === 'font') && (
        <fieldset>
          <legend className="label mb-0">{t('cf.mode')}</legend>
          <div className="flex gap-3">
            {(['rules', 'gradient'] as const).map((mode) => (
              <label key={mode} className="flex items-center gap-1">
                <input type="radio" name={`${uid}-mode`} checked={(f.kind === 'gradient') === (mode === 'gradient')} onChange={() => setMode(mode)} />
                {t(`cf.mode.${mode}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Field label={t('cf.basis')} id={`${uid}-basis`}>
        <select
          id={`${uid}-basis`}
          className="input h-7 text-xs"
          value={f.basis?.kind === 'measure' ? f.basis.measureId : ''}
          onChange={(e) => onChange({ ...f, basis: e.target.value ? { kind: 'measure', measureId: e.target.value } : undefined })}
          data-testid="cf-basis"
        >
          <option value="">{t('cf.basis.self')}</option>
          {measures.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          {f.basis && f.basis.kind === 'measure' && !basisMeasure && <option value={f.basis.measureId}>⚠ {f.basis.measureId}</option>}
        </select>
      </Field>

      {(f.kind === 'rules' || f.kind === 'icons') && <RulesEditor f={f} single={single} percent={basisIsPercent} text={basisIsText} onChange={onChange} />}
      {f.kind === 'gradient' && f.gradient && <GradientEditor f={f} single={single} percent={basisIsPercent} onChange={onChange} />}
      {f.kind === 'dataBar' && f.bar && <DataBarEditor f={f} single={single} percent={basisIsPercent} onChange={onChange} />}

      {(visual.type === 'table' || visual.type === 'matrix') && (
        <fieldset>
          <legend className="label mb-0">{t('cf.scope')}</legend>
          {(visual.type === 'matrix' ? (['values', 'subtotals', 'totals'] as const) : (['values', 'totals'] as const)).map((k) => (
            <label key={k} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={(f.scope ?? DEFAULT_SCOPE)[k]}
                onChange={(e) => onChange({ ...f, scope: { ...(f.scope ?? DEFAULT_SCOPE), [k]: e.target.checked } })}
                data-testid={`cf-scope-${k}`}
              />
              {visual.type === 'table' && k === 'totals' ? t('table.total') : t(`cf.scope.${k}`)}
            </label>
          ))}
          {visual.type === 'matrix' && <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{t('cf.scopeHint')}</p>}
        </fieldset>
      )}
      <CfPreview f={f} percent={basisIsPercent} />
    </div>
  );
}

// -----------------------------------------------------------------------------
// Masukan angka (persen ditampilkan ×100)

function NumberInput({ value, onChange, percent, label, id, testId }: { value: number | null | undefined; onChange(v: number | null): void; percent?: boolean; label: string; id?: string; testId?: string }) {
  const shown = value === null || value === undefined ? '' : String(percent ? Math.round(value * 100 * 1e9) / 1e9 : value);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-0.5">
      <input
        id={id}
        type="number"
        step="any"
        className="input h-7 min-w-0 text-xs"
        aria-label={label}
        value={shown}
        data-testid={testId}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return onChange(null);
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(percent ? n / 100 : n);
        }}
      />
      {percent && <span aria-hidden="true">%</span>}
    </span>
  );
}

function ColorPicker({ value, onChange, label, includeNeutral }: { value: CfScaleColor; onChange(c: CfScaleColor): void; label: string; includeNeutral?: boolean }) {
  const t = useT();
  const name = useId();
  const mode = useReportStore((s) => s.theme.mode);
  const colors: CfScaleColor[] = includeNeutral ? ['neutral', ...CF_COLOR_NAMES] : CF_COLOR_NAMES;
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {colors.map((c) => {
        const hex = c === 'neutral' ? (mode === 'dark' ? '#2a2b30' : '#f4f4f2') : CF_COLORS[mode][c].ink;
        return (
          <label key={c} className="cursor-pointer" title={t(`cf.color.${c}`)}>
            <input type="radio" name={name} className="peer sr-only" checked={value === c} onChange={() => onChange(c)} aria-label={t(`cf.color.${c}`)} />
            <span
              className="block h-5 w-5 rounded-full border border-[var(--border-strong)] peer-checked:ring-2 peer-checked:ring-[var(--text-primary)] peer-checked:ring-offset-1 peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--focus)]"
              style={{ backgroundColor: hex }}
            />
          </label>
        );
      })}
    </div>
  );
}

function IconSelect({ value, onChange, label }: { value: CfIcon; onChange(i: CfIcon): void; label: string }) {
  const t = useT();
  return (
    <select className="input h-7 text-xs" value={value} onChange={(e) => onChange(e.target.value as CfIcon)} aria-label={label}>
      {ICONS.map((i) => (
        <option key={i} value={i}>
          {t(`cf.icon.${i}`)}
        </option>
      ))}
    </select>
  );
}

function RulesEditor({ f, single, percent, text, onChange }: { f: ConditionalFormat; single: boolean; percent: boolean; text: boolean; onChange(next: ConditionalFormat): void }) {
  const t = useT();
  const uid = useId();
  const rules = f.rules ?? [];
  const thresholds = single ? 'number' : (f.thresholds ?? 'number');
  const asPercentValue = percent && thresholds === 'number';
  const setRules = (next: CfRule[]) => onChange({ ...f, rules: next });
  const setRule = (i: number, patch: Partial<CfRule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const isIcons = f.kind === 'icons';

  return (
    <div className="space-y-1.5">
      {isIcons && (
        <Field label={t('cf.iconSet')} id={`${uid}-set`}>
          <select
            id={`${uid}-set`}
            className="input h-7 text-xs"
            value=""
            onChange={(e) => e.target.value && onChange({ ...f, thresholds: 'percent', rules: iconSetRules(e.target.value as keyof typeof ICON_SETS) })}
            disabled={single}
          >
            <option value="">{t('cf.iconSet.custom')}</option>
            {(Object.keys(ICON_SETS) as Array<keyof typeof ICON_SETS>).map((k) => (
              <option key={k} value={k}>
                {t(`cf.iconSet.${k}`)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!single && (
        <Field label={t('cf.thresholds')} id={`${uid}-thr`}>
          <select id={`${uid}-thr`} className="input h-7 text-xs" value={thresholds} onChange={(e) => onChange({ ...f, thresholds: e.target.value as 'number' | 'percent' })}>
            <option value="number">{t('cf.thresholds.number')}</option>
            <option value="percent">{t('cf.thresholds.percent')}</option>
          </select>
        </Field>
      )}
      {single && <p className="text-[11px] text-[var(--text-muted)]">{t('cf.singleValueHint')}</p>}
      {asPercentValue && <p className="text-[11px] text-[var(--text-muted)]">{t('cf.percentHint')}</p>}
      <p className="text-[11px] text-[var(--text-muted)]">{t('cf.ruleOrder')}</p>
      <ol className="space-y-1.5">
        {rules.map((r, i) => {
          const n = i + 1;
          const textOp = r.op === 'contains' || r.op === 'notContains' || ((r.op === 'eq' || r.op === 'neq') && text);
          const noValue = r.op === 'blank' || r.op === 'notBlank';
          return (
            <li key={i} className="space-y-1 rounded border border-[var(--border)] p-1.5" data-testid="cf-rule">
              <div className="flex items-center gap-1">
                <span className="flex-1 font-medium">{t('cf.rule', { n })}</span>
                {i > 0 && (
                  <button type="button" className="icon-btn h-5 w-5" aria-label={t('cf.moveRuleUp', { n })} onClick={() => setRules([...rules.slice(0, i - 1), r, rules[i - 1]!, ...rules.slice(i + 1)])}>
                    <Icon name="arrowUp" size={12} />
                  </button>
                )}
                <button type="button" className="icon-btn h-5 w-5" aria-label={t('cf.removeRule', { n })} onClick={() => setRules(rules.filter((_, j) => j !== i))}>
                  <Icon name="x" size={12} />
                </button>
              </div>
              <select className="input h-7 text-xs" value={r.op} onChange={(e) => setRule(i, { op: e.target.value as CfOperator })} aria-label={t('cf.condition', { n })} data-testid="cf-op">
                {OPS.map((op) => (
                  <option key={op} value={op}>
                    {t(`cf.op.${op}`)}
                  </option>
                ))}
              </select>
              {!noValue && (
                <div className="flex items-center gap-1">
                  {textOp ? (
                    <input
                      className="input h-7 text-xs"
                      value={r.value === null || r.value === undefined ? '' : String(r.value)}
                      onChange={(e) => setRule(i, { value: e.target.value })}
                      aria-label={`${t('cf.value')} (${t('cf.rule', { n })})`}
                      data-testid="cf-value"
                    />
                  ) : (
                    <NumberInput
                      value={typeof r.value === 'number' ? r.value : r.value !== null && r.value !== undefined && r.value !== '' && Number.isFinite(Number(r.value)) ? Number(r.value) : null}
                      onChange={(v) => setRule(i, { value: v })}
                      percent={asPercentValue}
                      label={`${t('cf.value')} (${t('cf.rule', { n })})`}
                      testId="cf-value"
                    />
                  )}
                  {r.op === 'between' && (
                    <>
                      <span>–</span>
                      <NumberInput value={r.value2} onChange={(v) => setRule(i, { value2: v })} percent={asPercentValue} label={`${t('cf.value2')} (${t('cf.rule', { n })})`} testId="cf-value2" />
                    </>
                  )}
                </div>
              )}
              {r.op === 'between' && (
                <div className="flex flex-col">
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={r.lowerInclusive !== false} onChange={(e) => setRule(i, { lowerInclusive: e.target.checked })} />
                    {t('cf.lowerInclusive')}
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={r.upperInclusive !== false} onChange={(e) => setRule(i, { upperInclusive: e.target.checked })} />
                    {t('cf.upperInclusive')}
                  </label>
                </div>
              )}
              <ColorPicker value={r.color} onChange={(c) => setRule(i, { color: c as CfColor })} label={t('cf.colorOf', { n })} />
              <div className="flex items-center gap-1">
                <IconSelect value={r.icon} onChange={(icon) => setRule(i, { icon })} label={`${isIcons ? t('cf.icon') : t('cf.marker')} (${t('cf.rule', { n })})`} />
              </div>
              <input
                className="input h-7 text-xs"
                value={r.label ?? ''}
                placeholder={t('cf.labelPlaceholder')}
                onChange={(e) => setRule(i, { label: e.target.value || undefined })}
                aria-label={`${t('cf.label')} (${t('cf.rule', { n })})`}
              />
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="btn h-7 w-full text-xs"
        data-testid="cf-add-rule"
        onClick={() =>
          setRules([
            ...rules,
            {
              op: 'gt',
              value: 0,
              color: isIcons ? 'gray' : RULE_COLORS[rules.length % RULE_COLORS.length]!,
              icon: isIcons ? 'circle' : RULE_MARKERS[rules.length % RULE_MARKERS.length]!,
            },
          ])
        }
      >
        <Icon name="plus" size={14} />
        {t('cf.addRule')}
      </button>
    </div>
  );
}

function BoundInput({ label, bound, onChange, allowAuto, percent }: { label: string; bound: CfBound; onChange(b: CfBound): void; allowAuto: boolean; percent: boolean }) {
  const t = useT();
  const id = useId();
  return (
    <div className="flex items-center gap-1">
      <label className="w-16 shrink-0" htmlFor={id}>
        {label}
      </label>
      {allowAuto && (
        <select
          id={id}
          className="input h-7 w-24 shrink-0 text-xs"
          value={bound.kind}
          onChange={(e) => onChange(e.target.value === 'auto' ? { kind: 'auto' } : { kind: 'number', value: 0 })}
        >
          <option value="auto">{t('cf.bound.auto')}</option>
          <option value="number">{t('cf.bound.number')}</option>
        </select>
      )}
      {bound.kind === 'number' && (
        <NumberInput
          id={allowAuto ? undefined : id}
          value={bound.value}
          onChange={(v) => onChange({ kind: 'number', value: v ?? 0 })}
          percent={percent}
          label={t('cf.boundValue', { name: label })}
        />
      )}
    </div>
  );
}

function GradientEditor({ f, single, percent, onChange }: { f: ConditionalFormat; single: boolean; percent: boolean; onChange(next: ConditionalFormat): void }) {
  const t = useT();
  const uid = useId();
  const g = f.gradient!;
  const three = g.colors.length >= 3;
  const setG = (patch: Partial<typeof g>) => onChange({ ...f, gradient: { ...g, ...patch } });
  const presetKey = Object.entries(GRADIENT_PRESETS).find(([, c]) => c.join() === g.colors.join())?.[0] ?? '';
  return (
    <div className="space-y-1.5">
      <Field label={t('cf.preset')} id={`${uid}-preset`}>
        <select
          id={`${uid}-preset`}
          className="input h-7 text-xs"
          value={presetKey}
          onChange={(e) => {
            const colors = GRADIENT_PRESETS[e.target.value];
            if (colors) setG({ colors: [...colors], ...(colors.length >= 3 && !g.mid ? { mid: { kind: 'auto' } } : {}) });
          }}
          data-testid="cf-preset"
        >
          {!presetKey && <option value="">{t('cf.iconSet.custom')}</option>}
          {Object.keys(GRADIENT_PRESETS).map((k) => (
            <option key={k} value={k}>
              {t(`cf.preset.${k}` as MessageKey)}
            </option>
          ))}
        </select>
      </Field>
      {single && <p className="text-[11px] text-[var(--text-muted)]">{t('cf.singleValueHint')}</p>}
      <div className="space-y-1">
        <BoundInput label={t('cf.min')} bound={g.min} onChange={(min) => setG({ min })} allowAuto={!single} percent={percent} />
        <ColorPicker value={g.colors[0]!} onChange={(c) => setG({ colors: [c, ...g.colors.slice(1)] })} label={`${t('cf.color')} ${t('cf.min')}`} includeNeutral />
        {three && (
          <>
            <BoundInput label={t('cf.mid')} bound={g.mid ?? { kind: 'auto' }} onChange={(mid) => setG({ mid })} allowAuto percent={percent} />
            <ColorPicker value={g.colors[1]!} onChange={(c) => setG({ colors: [g.colors[0]!, c, g.colors[2]!] })} label={`${t('cf.color')} ${t('cf.mid')}`} includeNeutral />
          </>
        )}
        <BoundInput label={t('cf.max')} bound={g.max} onChange={(max) => setG({ max })} allowAuto={!single} percent={percent} />
        <ColorPicker value={g.colors[g.colors.length - 1]!} onChange={(c) => setG({ colors: [...g.colors.slice(0, -1), c] })} label={`${t('cf.color')} ${t('cf.max')}`} includeNeutral />
      </div>
      <label className="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={three}
          onChange={(e) => setG(e.target.checked ? { colors: [g.colors[0]!, 'neutral', g.colors[g.colors.length - 1]!], mid: { kind: 'auto' } } : { colors: [g.colors[0]!, g.colors[g.colors.length - 1]!], mid: undefined })}
        />
        {t('cf.threeColors')}
      </label>
      <Field label={t('cf.blank')} id={`${uid}-blank`}>
        <select id={`${uid}-blank`} className="input h-7 text-xs" value={g.blank} onChange={(e) => setG({ blank: e.target.value as 'none' | 'zero' })}>
          <option value="none">{t('cf.blank.none')}</option>
          <option value="zero">{t('cf.blank.zero')}</option>
        </select>
      </Field>
    </div>
  );
}

function DataBarEditor({ f, single, percent, onChange }: { f: ConditionalFormat; single: boolean; percent: boolean; onChange(next: ConditionalFormat): void }) {
  const t = useT();
  const bar = f.bar!;
  const setB = (patch: Partial<typeof bar>) => onChange({ ...f, bar: { ...bar, ...patch } });
  return (
    <div className="space-y-1.5">
      {single && <p className="text-[11px] text-[var(--text-muted)]">{t('cf.singleValueHint')}</p>}
      <BoundInput label={t('cf.min')} bound={bar.min} onChange={(min) => setB({ min })} allowAuto={!single} percent={percent} />
      <BoundInput label={t('cf.max')} bound={bar.max} onChange={(max) => setB({ max })} allowAuto={!single} percent={percent} />
      <span className="label mb-0">{t('cf.positive')}</span>
      <ColorPicker value={bar.positive} onChange={(c) => setB({ positive: c as CfColor })} label={t('cf.positive')} />
      <span className="label mb-0">{t('cf.negative')}</span>
      <ColorPicker value={bar.negative} onChange={(c) => setB({ negative: c as CfColor })} label={t('cf.negative')} />
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={bar.barOnly ?? false} onChange={(e) => setB({ barOnly: e.target.checked })} />
        {t('cf.barOnly')}
      </label>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Pratinjau

function boundText(b: CfBound | undefined, t: TFunction, locale: string, percent: boolean): string {
  if (!b || b.kind === 'auto') return t('cf.bound.auto');
  return formatNumber(b.value, locale, percent ? { kind: 'percent' } : { kind: 'auto' });
}

/** Pratinjau langsung di panel; visual di kanvas juga langsung mengikuti perubahan. */
function CfPreview({ f, percent }: { f: ConditionalFormat; percent: boolean }) {
  const t = useT();
  const locale = useLocale();
  const mode = useReportStore((s) => s.theme.mode);
  const num = (n: number) => formatNumber(percent && f.thresholds !== 'percent' ? n * 100 : n, locale);
  let body: ReactNode = null;
  if ((f.kind === 'rules' || f.kind === 'icons') && f.rules) {
    body = (
      <ul className="space-y-0.5">
        {f.rules.map((r, i) => {
          const bg = f.kind === 'rules' && (f.apply ?? 'background') === 'background' ? CF_COLORS[mode][r.color].soft : undefined;
          const fg = f.kind === 'rules' && f.apply === 'font' ? CF_COLORS[mode][r.color].ink : undefined;
          const label = describeRule(r, f.thresholds, t, (n) => (percent && f.thresholds !== 'percent' ? `${num(n)}%` : num(n)));
          return (
            <li key={i} className="flex items-center gap-1.5 rounded px-1.5 py-0.5" style={{ backgroundColor: bg, color: fg }}>
              <CfGlyph icon={r.icon} color={CF_COLORS[mode][r.color].ink} />
              <span className="truncate">{label}</span>
            </li>
          );
        })}
      </ul>
    );
  } else if (f.kind === 'gradient' && f.gradient) {
    const stops = gradientStops(f.gradient, mode, f.apply ?? 'background');
    const samples = Array.from({ length: 11 }, (_, i) => colorAlong(stops, i / 10));
    const g = f.gradient;
    body = (
      <div>
        <div className="h-4 rounded" style={{ background: `linear-gradient(to right, ${samples.join(', ')})` }} aria-hidden="true" />
        <div className="mt-0.5 flex justify-between text-[11px] text-[var(--text-muted)]">
          <span>{boundText(g.min, t, locale, percent)}</span>
          {g.colors.length >= 3 && <span>{boundText(g.mid, t, locale, percent)}</span>}
          <span>{boundText(g.max, t, locale, percent)}</span>
        </div>
      </div>
    );
  } else if (f.kind === 'dataBar' && f.bar) {
    const domain = { min: -50, max: 100 };
    body = (
      <ul className="space-y-0.5">
        {[100, 40, -50].map((v) => {
          const geo = dataBarGeometry({ ...f.bar!, min: { kind: 'auto' }, max: { kind: 'auto' } }, v, domain)!;
          return (
            <li key={v} className="relative h-5 rounded border border-[var(--border)]">
              <span className="absolute top-0.5 bottom-0.5" style={{ left: `${geo.start}%`, width: `${geo.end - geo.start}%`, backgroundColor: CF_COLORS[mode][geo.negative ? f.bar!.negative : f.bar!.positive].bar }} />
              <span className="absolute top-0 bottom-0 w-px bg-[var(--text-muted)]" style={{ left: `${geo.axis}%` }} />
              <span className="relative block px-1 text-right leading-5">{v < 0 ? `${v} (${t('cf.previewNegative')})` : v}</span>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="rounded-md bg-[var(--surface-2)] p-1.5" data-testid="cf-preview">
      <p className="label mb-1">{t('cf.preview')}</p>
      {body}
    </div>
  );
}
