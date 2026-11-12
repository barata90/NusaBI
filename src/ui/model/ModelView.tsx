import { useMemo, useState } from 'react';
import { autoDetectRelationships, createRelationship, evaluateRelationship, toggleRelationship } from '../../app/actions';
import { toast } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import type { RelationshipCheck, RelationshipVerdict } from '../../model/relationships';
import { useModelStore } from '../../model/store';
import type { Relationship, TableMeta } from '../../model/types';
import { Icon } from '../common/Icon';
import { describeError } from '../errors';
import { MeasuresPanel } from './MeasuresPanel';

export function ModelView() {
  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col overflow-auto">
        <RelationshipsPanel />
        <ModelDiagram />
      </div>
      <MeasuresPanel />
    </div>
  );
}

function RelationshipsPanel() {
  const t = useT();
  const tables = useModelStore((s) => s.tables);
  const relationships = useModelStore((s) => s.relationships);
  const removeRelationship = useModelStore((s) => s.removeRelationship);
  const name = (id: string) => tables.find((x) => x.id === id)?.name ?? id;

  return (
    <section className="border-b border-[var(--border)] bg-[var(--surface)] p-4" aria-labelledby="rel-title">
      <div className="mb-3 flex items-center gap-2">
        <h2 id="rel-title" className="text-base font-semibold">
          {t('model.relationships')}
        </h2>
        <div className="flex-1" />
        <button type="button" className="btn" onClick={() => void autoDetectRelationships()} disabled={tables.length < 2}>
          <Icon name="wand" size={15} /> {t('model.autoDetect')}
        </button>
      </div>
      {relationships.length === 0 ? (
        <p className="mb-3 text-sm text-[var(--text-secondary)]">{t('model.noRelationships')}</p>
      ) : (
        <ul className="mb-4 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
          {relationships.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="font-medium">
                {name(r.fromTableId)}[{r.fromColumn}]
              </span>
              <span className="text-[var(--text-muted)]" aria-hidden="true">
                *—1
              </span>
              <span className="sr-only">{t('model.manySide')} → {t('model.oneSide')}</span>
              <span className="font-medium">
                {name(r.toTableId)}[{r.toColumn}]
              </span>
              <span className="text-xs text-[var(--text-muted)]">
                {r.active
                  ? t('model.flow', { one: name(r.toTableId), many: name(r.fromTableId) })
                  : t('model.inactiveHint', { a: `${name(r.fromTableId)}[${r.fromColumn}]`, b: `${name(r.toTableId)}[${r.toColumn}]` })}
              </span>
              <div className="flex-1" />
              <button
                type="button"
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.active ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'bg-[var(--hover)] text-[var(--text-muted)]'}`}
                onClick={() => toggleRelationship(r.id)}
                aria-pressed={r.active}
                title={t('model.toggleActive')}
              >
                {r.active ? t('model.active') : t('model.inactive')}
              </button>
              <button type="button" className="icon-btn" onClick={() => removeRelationship(r.id)} aria-label={t('model.deleteRelationship')}>
                <Icon name="trash" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {tables.length >= 2 ? <AddRelationship tables={tables} /> : <p className="text-sm text-[var(--text-muted)]">{t('model.needTwoTables')}</p>}
    </section>
  );
}

function AddRelationship({ tables }: { tables: TableMeta[] }) {
  const t = useT();
  const locale = useLocale();
  const [fromTableId, setFromTable] = useState(tables[0]!.id);
  const [toTableId, setToTable] = useState(tables[1]!.id);
  const fromTable = tables.find((x) => x.id === fromTableId) ?? tables[0]!;
  const toTable = tables.find((x) => x.id === toTableId) ?? tables[1]!;
  const [fromColumn, setFromColumn] = useState(fromTable.columns[0]?.name ?? '');
  const [toColumn, setToColumn] = useState(toTable.columns[0]?.name ?? '');
  const [result, setResult] = useState<{ check: RelationshipCheck; verdict: RelationshipVerdict } | null>(null);
  const [busy, setBusy] = useState(false);
  const candidate: Omit<Relationship, 'id' | 'active'> = { fromTableId: fromTable.id, fromColumn, toTableId: toTable.id, toColumn };

  const check = async () => {
    setBusy(true);
    try {
      setResult(await evaluateRelationship(candidate));
    } catch (e) {
      toast('error', describeError(e, t));
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    setBusy(true);
    try {
      const verdict = await createRelationship(candidate);
      if (verdict.ok) setResult(null);
    } catch (e) {
      toast('error', describeError(e, t));
    } finally {
      setBusy(false);
    }
  };

  const tableSelect = (id: string, value: string, onChange: (v: string) => void) => (
    <select id={id} className="input h-9" value={value} onChange={(e) => onChange(e.target.value)}>
      {tables.map((tb) => (
        <option key={tb.id} value={tb.id}>
          {tb.name}
        </option>
      ))}
    </select>
  );
  const columnSelect = (id: string, table: TableMeta, value: string, onChange: (v: string) => void) => (
    <select id={id} className="input h-9" value={value} onChange={(e) => onChange(e.target.value)}>
      {table.columns.map((c) => (
        <option key={c.name} value={c.name}>
          {c.name} ({t(`type.${c.dataType}`)})
        </option>
      ))}
    </select>
  );

  const reasonText = (v: RelationshipVerdict, c: RelationshipCheck) => {
    if (v.ok) return null;
    switch (v.reason) {
      case 'duplicateKeys':
        return t('rel.duplicateKeys', { sample: c.duplicateSample.map(String).join(', ') });
      case 'typesIncompatible':
        return t('rel.typesIncompatible');
      case 'sameTable':
        return t('rel.sameTable');
      default:
        return t('rel.duplicateRelationship');
    }
  };

  return (
    <fieldset className="rounded-lg border border-[var(--border)] p-3">
      <legend className="px-1 text-sm font-semibold">{t('model.addRelationship')}</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="grid grid-cols-2 gap-2">
          <p className="col-span-2 text-xs font-semibold text-[var(--text-secondary)]">{t('model.manySide')}</p>
          <div>
            <label className="label" htmlFor="rel-from-t">
              {t('model.table')}
            </label>
            {tableSelect('rel-from-t', fromTable.id, (v) => {
              setFromTable(v);
              setFromColumn(tables.find((x) => x.id === v)?.columns[0]?.name ?? '');
              setResult(null);
            })}
          </div>
          <div>
            <label className="label" htmlFor="rel-from-c">
              {t('model.column')}
            </label>
            {columnSelect('rel-from-c', fromTable, fromColumn, (v) => {
              setFromColumn(v);
              setResult(null);
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <p className="col-span-2 text-xs font-semibold text-[var(--text-secondary)]">{t('model.oneSide')}</p>
          <div>
            <label className="label" htmlFor="rel-to-t">
              {t('model.table')}
            </label>
            {tableSelect('rel-to-t', toTable.id, (v) => {
              setToTable(v);
              setToColumn(tables.find((x) => x.id === v)?.columns[0]?.name ?? '');
              setResult(null);
            })}
          </div>
          <div>
            <label className="label" htmlFor="rel-to-c">
              {t('model.column')}
            </label>
            {columnSelect('rel-to-c', toTable, toColumn, (v) => {
              setToColumn(v);
              setResult(null);
            })}
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={() => void check()} disabled={busy}>
          <Icon name="check" size={15} /> {t('model.check')}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={busy || (result !== null && !result.verdict.ok)}>
          <Icon name="link" size={15} /> {t('model.create')}
        </button>
      </div>
      {result && (
        <div className="mt-3 space-y-1 text-sm" role="status">
          <p className="text-[var(--text-secondary)]">
            {t('rel.stats', {
              distinct: result.check.oneSideDistinct.toLocaleString(locale),
              rows: result.check.oneSideRows.toLocaleString(locale),
              manyRows: result.check.manyRows.toLocaleString(locale),
            })}
          </p>
          {!result.verdict.ok && <p className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]">{reasonText(result.verdict, result.check)}</p>}
          {result.verdict.ok &&
            result.verdict.warnings.map((w) => (
              <p key={w} className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]">
                {w === 'orphans'
                  ? t('rel.orphans', {
                      n: result.check.orphanRows.toLocaleString(locale),
                      table: fromTable.name,
                      // Tanda kutip memperlihatkan spasi di tepi nilai (mis. " P002").
                      sample: result.check.orphanSample.map((v) => (typeof v === 'string' && v !== v.trim() ? `"${v}"` : String(v))).join(', '),
                    }) + (result.check.orphanLooseMatches > 0 ? ` ${t('rel.orphansLoose', { n: result.check.orphanLooseMatches.toLocaleString(locale) })}` : '')
                  : w === 'oneSideNulls'
                    ? t('rel.oneSideNulls', { n: result.check.oneSideNulls })
                    : w === 'oneToOne'
                      ? t('rel.oneToOne')
                      : t('rel.inactiveAmbiguity')}
              </p>
            ))}
          {result.verdict.ok && result.verdict.warnings.length === 0 && <p className="text-[var(--accent-text)]">✓ {t('rel.ok')}</p>}
        </div>
      )}
    </fieldset>
  );
}

/** Diagram sederhana: tabel fakta di kiri, dimensi di kanan, garis relasi dengan penanda * dan 1. */
function ModelDiagram() {
  const t = useT();
  const tables = useModelStore((s) => s.tables);
  const relationships = useModelStore((s) => s.relationships);
  const layout = useMemo(() => {
    const facts = tables.filter((tb) => relationships.some((r) => r.fromTableId === tb.id));
    const dims = tables.filter((tb) => !facts.includes(tb));
    const W = 200;
    const H = 34;
    const gapY = 24;
    const pos = new Map<string, { x: number; y: number; h: number }>();
    const place = (list: TableMeta[], x: number) => {
      let y = 16;
      for (const tb of list) {
        const h = H + Math.min(tb.columns.length, 6) * 18 + 8;
        pos.set(tb.id, { x, y, h });
        y += h + gapY;
      }
      return y;
    };
    const h1 = place(facts, 16);
    const h2 = place(dims, 16 + W + 160);
    return { pos, width: 16 + W * 2 + 160 + 16, height: Math.max(h1, h2, 80), W };
  }, [tables, relationships]);

  if (tables.length === 0) return null;
  return (
    <section className="p-4" aria-labelledby="diagram-title">
      <h2 id="diagram-title" className="mb-2 text-base font-semibold">
        {t('model.diagram')}
      </h2>
      <div className="overflow-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]">
        <svg width={layout.width} height={layout.height} role="img" aria-label={t('model.diagram')} className="block">
          {relationships.map((r) => {
            const a = layout.pos.get(r.fromTableId);
            const b = layout.pos.get(r.toTableId);
            if (!a || !b) return null;
            const x1 = a.x + layout.W;
            const y1 = a.y + 17;
            const x2 = b.x;
            const y2 = b.y + 17;
            const sameSide = Math.abs(x1 - layout.W - x2) < 1;
            const path = sameSide
              ? `M${a.x + layout.W} ${y1} C ${a.x + layout.W + 60} ${y1}, ${b.x + layout.W + 60} ${y2}, ${b.x + layout.W} ${y2}`
              : `M${x1} ${y1} C ${x1 + 70} ${y1}, ${x2 - 70} ${y2}, ${x2} ${y2}`;
            return (
              <g key={r.id}>
                <path d={path} fill="none" stroke={r.active ? 'var(--accent)' : 'var(--text-muted)'} strokeWidth={1.5} strokeDasharray={r.active ? undefined : '5 4'} />
                <text x={x1 + 4} y={y1 - 4} fontSize={12} fill="var(--text-secondary)">
                  *
                </text>
                <text x={(sameSide ? b.x + layout.W : x2) + (sameSide ? 4 : -10)} y={y2 - 4} fontSize={12} fill="var(--text-secondary)">
                  1
                </text>
              </g>
            );
          })}
          {tables.map((tb) => {
            const p = layout.pos.get(tb.id)!;
            return (
              <g key={tb.id} transform={`translate(${p.x},${p.y})`}>
                <rect width={layout.W} height={p.h} rx={8} fill="var(--surface-2)" stroke="var(--border-strong)" />
                <rect width={layout.W} height={30} rx={8} fill="var(--selected)" />
                <text x={10} y={20} fontSize={13} fontWeight={600} fill="var(--text-primary)">
                  {tb.name.length > 24 ? `${tb.name.slice(0, 23)}…` : tb.name}
                </text>
                {tb.columns.slice(0, 6).map((c, i) => (
                  <text key={c.name} x={10} y={48 + i * 18} fontSize={12} fill="var(--text-secondary)">
                    {c.name.length > 26 ? `${c.name.slice(0, 25)}…` : c.name}
                  </text>
                ))}
                {tb.columns.length > 6 && (
                  <text x={layout.W - 10} y={p.h - 8} fontSize={11} textAnchor="end" fill="var(--text-muted)">
                    +{tb.columns.length - 6}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
