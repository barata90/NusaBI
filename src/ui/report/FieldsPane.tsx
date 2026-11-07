import { useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { toast } from '../../app/uiStore';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import type { ColumnMeta, TableMeta } from '../../model/types';
import { findVisual, useReportStore } from '../../report/store';
import { VISUALS } from '../../visuals/registry';
import { TYPE_ICON } from '../data/DataGrid';
import { Icon } from '../common/Icon';
import { Menu } from '../common/Menu';
import { dragFieldLabel, refsForWell, type DragField } from './fieldDrag';

/** Kolom disembunyikan dari panel field (penanda tabel, atau penanda kolom lama). */
export function columnHidden(table: TableMeta, column: ColumnMeta): boolean {
  return !!column.hidden || !!table.hiddenColumns?.includes(column.name);
}

/**
 * Panel Data: tabel → kolom dan measure, dapat diseret ke sumur field atau ditambahkan lewat menu.
 * Tabel, kolom, dan measure dapat disembunyikan dari panel ini; tetap dapat dipakai di model,
 * measure, dan visual yang sudah memakainya. "Tampilkan tersembunyi" menampilkannya kembali.
 */
export function FieldsPane() {
  const t = useT();
  const tables = useModelStore((s) => s.tables);
  const measures = useModelStore((s) => s.measures);
  const setTableHidden = useModelStore((s) => s.setTableHidden);
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const q = query.trim().toLowerCase();

  const hiddenCount = useMemo(
    () => tables.filter((x) => x.hidden).length + tables.reduce((n, x) => n + x.columns.filter((c) => columnHidden(x, c)).length, 0) + measures.filter((m) => m.hidden).length,
    [tables, measures],
  );
  const groups = useMemo(
    () =>
      tables
        .filter((table) => showHidden || !table.hidden)
        .map((table) => ({
          table,
          measures: measures.filter((m) => m.tableId === table.id && (showHidden || !m.hidden) && (!q || m.name.toLowerCase().includes(q))),
          columns: table.columns.filter((c) => (showHidden || !columnHidden(table, c)) && (!q || c.name.toLowerCase().includes(q) || table.name.toLowerCase().includes(q))),
        }))
        .filter((g) => g.columns.length + g.measures.length > 0 || (showHidden && !q)),
    [tables, measures, q, showHidden],
  );
  const orphanMeasures = measures.filter((m) => !tables.some((tb) => tb.id === m.tableId) && (showHidden || !m.hidden) && (!q || m.name.toLowerCase().includes(q)));

  return (
    <aside className="flex w-64 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)]" aria-label={t('pane.fields')}>
      <div className="border-b border-[var(--border)] p-3">
        <h2 className="panel-title mb-2">{t('pane.fields')}</h2>
        <div className="relative">
          <Icon name="search" size={14} className="pointer-events-none absolute top-2 left-2 text-[var(--text-muted)]" />
          <input type="search" className="input h-8 pl-7" placeholder={t('fields.search')} aria-label={t('fields.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} data-testid="fields-show-hidden" />
          {t('fields.showHidden', { n: hiddenCount })}
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2">
        {tables.length === 0 && <p className="p-2 text-sm text-[var(--text-muted)]">{t('report.noData')}</p>}
        {tables.length > 0 && groups.length === 0 && <p className="p-2 text-sm text-[var(--text-muted)]">{t('fields.noMatch')}</p>}
        {groups.map(({ table, columns, measures: ms }) => {
          const open = !collapsed.has(table.id) || !!q;
          return (
            <div key={table.id} className="group/table mb-1">
              <div className="flex items-center">
                <button
                  type="button"
                  className={`flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-1 text-left text-sm font-semibold hover:bg-[var(--hover)] ${table.hidden ? 'opacity-60' : ''}`}
                  aria-expanded={open}
                  onClick={() =>
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(table.id)) next.delete(table.id);
                      else next.add(table.id);
                      return next;
                    })
                  }
                >
                  <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
                  <Icon name="table" size={15} className="text-[var(--text-muted)]" />
                  <span className="truncate">{table.name}</span>
                  {table.hidden && <Icon name="eyeOff" size={13} className="shrink-0 text-[var(--text-muted)]" aria-label={t('fields.hiddenBadge')} />}
                </button>
                <HideToggle hidden={!!table.hidden} name={table.name} onToggle={() => setTableHidden(table.id, !table.hidden)} />
              </div>
              {open && (
                <ul className="ml-4">
                  {ms.map((m) => (
                    <FieldItem key={m.id} field={{ kind: 'measure', measure: m }} />
                  ))}
                  {columns.map((c) => (
                    <FieldItem key={c.name} field={{ kind: 'column', table, column: c }} />
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {orphanMeasures.length > 0 && (
          <ul>
            {orphanMeasures.map((m) => (
              <FieldItem key={m.id} field={{ kind: 'measure', measure: m }} />
            ))}
          </ul>
        )}
      </div>
      <p className="border-t border-[var(--border)] p-2 text-xs text-[var(--text-muted)]">{t('fields.dragHint')}</p>
    </aside>
  );
}

function iconFor(field: DragField) {
  return field.kind === 'measure' ? 'sigma' : TYPE_ICON[(field.column as ColumnMeta).dataType];
}

/** Tombol sembunyikan/tampilkan di panel field. */
function HideToggle({ hidden, name, onToggle }: { hidden: boolean; name: string; onToggle(): void }) {
  const t = useT();
  const label = hidden ? t('fields.unhide', { name }) : t('fields.hide', { name });
  return (
    <button
      type="button"
      className={`icon-btn h-6 w-6 shrink-0 ${hidden ? '' : 'opacity-0 group-hover:opacity-100 group-hover/table:opacity-100 focus:opacity-100'}`}
      aria-pressed={hidden}
      aria-label={label}
      title={label}
      onClick={onToggle}
      data-testid={`hide-${name}`}
    >
      <Icon name={hidden ? 'eyeOff' : 'eye'} size={13} />
    </button>
  );
}

function FieldItem({ field }: { field: DragField }) {
  const t = useT();
  const setColumnHidden = useModelStore((s) => s.setColumnHidden);
  const setMeasureHidden = useModelStore((s) => s.setMeasureHidden);
  const hidden = field.kind === 'measure' ? !!field.measure.hidden : columnHidden(field.table as TableMeta, field.column as ColumnMeta);
  const id = field.kind === 'measure' ? `m:${field.measure.id}` : `c:${(field.table as TableMeta).id}:${field.column.name}`;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, data: { field } });
  const selectedId = useReportStore((s) => s.selectedVisualId);
  const pages = useReportStore((s) => s.pages);
  const addField = useReportStore((s) => s.addField);
  const found = selectedId ? findVisual(pages, selectedId) : null;
  const name = field.kind === 'measure' ? field.measure.name : field.column.name;

  const wellItems = found
    ? VISUALS[found.visual.type].wells.map((w) => ({
        label: t(w.label),
        onSelect: () => {
          const refs = refsForWell(field, w, found.visual.type);
          if (!refs) {
            toast('warning', t('well.columnOnly'));
            return;
          }
          refs.forEach((r) => addField(found.visual.id, w.id, r));
        },
      }))
    : [{ label: t('pane.noSelection'), onSelect: () => undefined, disabled: true }];

  return (
    <li className="group flex items-center">
      <div
        ref={setNodeRef}
        {...listeners}
        {...attributes}
        aria-roledescription="draggable"
        aria-label={dragFieldLabel(field)}
        className={`flex min-w-0 flex-1 cursor-grab items-center gap-1.5 rounded px-1.5 py-1 text-sm hover:bg-[var(--hover)] ${isDragging ? 'opacity-40' : hidden ? 'opacity-60' : ''}`}
        data-testid={`field-${name}`}
      >
        <Icon name={iconFor(field)} size={14} className={field.kind === 'measure' ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'} />
        <span className="truncate">{name}</span>
      </div>
      <HideToggle
        hidden={hidden}
        name={name}
        onToggle={() =>
          field.kind === 'measure' ? setMeasureHidden(field.measure.id, !hidden) : setColumnHidden((field.table as TableMeta).id, field.column.name, !hidden)
        }
      />
      <Menu
        label={t('fields.addTo', { field: name })}
        align="right"
        triggerClassName="icon-btn h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
        trigger={<Icon name="plus" size={14} />}
        items={wellItems}
      />
    </li>
  );
}
