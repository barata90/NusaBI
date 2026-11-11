import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { runQuery } from '../../app/services';
import { selectListForPreview } from '../../engine/import/importer';
import { quoteIdent } from '../../engine/sql';
import { useLocale, useT } from '../../i18n';
import type { Scalar } from '../../model/filters';
import { isNumericType, type ColumnMeta, type DataType, type TableMeta } from '../../model/types';
import { formatValue } from '../../visuals/format';
import { Icon, type IconName } from '../common/Icon';

const PAGE = 200;
const ROW_H = 28;
const COL_W = 160;
/**
 * T28: browser membatasi tinggi elemen (Chromium ±33,5 juta piksel, yaitu ±1,2 juta baris × 28 px).
 * Di atas batas ini area gulir dibuat setinggi MAX_PX dan posisi gulir dipetakan proporsional ke
 * indeks baris, sehingga setiap baris (termasuk yang terakhir) dapat dijangkau.
 */
const MAX_PX = 8_000_000;
const OVERSCAN = 20;

export const TYPE_ICON: Record<DataType, IconName> = {
  integer: 'hash',
  decimal: 'hash',
  text: 'text',
  boolean: 'toggle',
  date: 'calendar',
  datetime: 'calendar',
  time: 'calendar',
  other: 'info',
};

/**
 * Pratinjau tabel dengan virtual scrolling baris & kolom. Data diambil per halaman 200 baris
 * memakai rentang rowid (stabil dan cepat untuk jutaan baris), hanya untuk halaman yang terlihat.
 */
export function DataGrid({ table, onColumnClick }: { table: TableMeta; onColumnClick(col: ColumnMeta): void }) {
  const t = useT();
  const locale = useLocale();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<Map<number, Scalar[][]>>(new Map());
  const loading = useRef(new Set<number>());
  const columns = table.columns;
  const selectList = useMemo(() => selectListForPreview(columns), [columns]);
  // T06: halaman yang sudah dimuat dibuang setiap kali metadata tabel berubah (objek tabel baru dari
  // store: ubah tipe, langkah transformasi, ganti sumber), bukan hanya bila nama/jumlah baris/kolom
  // berubah. Jawaban query lama yang datang terlambat diabaikan lewat nomor generasi.
  const generation = useRef(0);

  useEffect(() => {
    generation.current++;
    setPages(new Map());
    loading.current.clear();
  }, [table]);

  const scaled = table.rowCount * ROW_H > MAX_PX;
  const [scroll, setScroll] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    setScroll({ top: 0, height: el?.clientHeight || 600 });
  }, [table.id, scaled]);
  const rows = useVirtualizer({
    count: scaled ? 0 : table.rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: OVERSCAN,
  });
  const cols = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => COL_W,
    overscan: 4,
  });

  // Baris yang dirender: dari virtualizer, atau (mode berskala) dari pemetaan posisi gulir ke indeks.
  const items: Array<{ index: number; key: number; start: number }> = useMemo(() => {
    if (!scaled) return rows.getVirtualItems().map((v) => ({ index: v.index, key: v.index, start: v.start }));
    const viewport = Math.max(ROW_H, scroll.height - ROW_H);
    const visible = Math.ceil(viewport / ROW_H);
    const maxScroll = Math.max(1, MAX_PX + ROW_H - scroll.height);
    const lastFirst = Math.max(0, table.rowCount - visible);
    const firstVisible = Math.min(lastFirst, Math.round((Math.min(scroll.top, maxScroll) / maxScroll) * lastFirst));
    const out: Array<{ index: number; key: number; start: number }> = [];
    for (let i = Math.max(0, firstVisible - OVERSCAN); i < Math.min(table.rowCount, firstVisible + visible + OVERSCAN); i++) {
      out.push({ index: i, key: i, start: scroll.top + (i - firstVisible) * ROW_H });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scaled, scroll, table.rowCount, scaled ? null : rows.getVirtualItems()]);
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;

  useEffect(() => {
    const need: number[] = [];
    for (let p = Math.floor(first / PAGE); p <= Math.floor(last / PAGE); p++) {
      if (!pages.has(p) && !loading.current.has(p)) need.push(p);
    }
    const gen = generation.current;
    for (const p of need) {
      loading.current.add(p);
      const sql = `SELECT ${selectList} FROM ${quoteIdent(table.sqlName)} WHERE rowid >= ${p * PAGE} AND rowid < ${(p + 1) * PAGE} ORDER BY rowid`;
      runQuery(sql)
        .then((res) => {
          if (gen === generation.current) setPages((prev) => new Map(prev).set(p, res.rows));
        })
        .catch(() => undefined)
        .finally(() => {
          if (gen === generation.current) loading.current.delete(p);
        });
    }
  }, [first, last, pages, selectList, table]);

  const totalWidth = cols.getTotalSize() + 72;

  return (
    <div
      ref={scrollRef}
      className="relative h-full overflow-auto text-sm"
      role="grid"
      aria-rowcount={table.rowCount + 1}
      aria-colcount={columns.length + 1}
      data-testid="data-grid"
      data-scaled={scaled || undefined}
      onScroll={scaled ? (e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight }) : undefined}
    >
      <div style={{ width: totalWidth, height: (scaled ? MAX_PX : rows.getTotalSize()) + ROW_H, position: 'relative' }}>
        {/* Header */}
        <div className="sticky top-0 z-10 flex border-b border-[var(--border-strong)] bg-[var(--surface-2)]" style={{ height: ROW_H, width: totalWidth }} role="row">
          <div className="sticky left-0 z-20 w-[72px] shrink-0 border-r border-[var(--border)] bg-[var(--surface-2)] px-2 text-xs leading-[28px] text-[var(--text-muted)]" role="columnheader">
            {t('data.rowNumber')}
          </div>
          <div className="relative" style={{ width: cols.getTotalSize() }}>
            {cols.getVirtualItems().map((vc) => {
              const col = columns[vc.index]!;
              return (
                <button
                  key={vc.key}
                  type="button"
                  role="columnheader"
                  onClick={() => onColumnClick(col)}
                  aria-label={t('data.columnMenu', { column: col.name, type: t(`type.${col.dataType}`) })}
                  title={`${col.name} · ${col.sqlType}`}
                  className="absolute top-0 flex h-full items-center gap-1.5 border-r border-[var(--border)] px-2 text-left text-xs font-semibold hover:bg-[var(--hover)]"
                  style={{ left: vc.start, width: vc.size }}
                >
                  <Icon name={TYPE_ICON[col.dataType]} size={14} className="shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate">{col.name}</span>
                </button>
              );
            })}
          </div>
        </div>
        {items.map((vr) => {
          const page = pages.get(Math.floor(vr.index / PAGE));
          const row = page?.[vr.index % PAGE];
          return (
            <div key={vr.key} role="row" aria-rowindex={vr.index + 2} className="absolute left-0 flex border-b border-[var(--border)]" style={{ top: vr.start + ROW_H, height: ROW_H, width: totalWidth }}>
              <div className="sticky left-0 z-[5] w-[72px] shrink-0 border-r border-[var(--border)] bg-[var(--surface-2)] px-2 text-right text-xs leading-[28px] text-[var(--text-muted)] tabular-nums" role="rowheader">
                {(vr.index + 1).toLocaleString(locale)}
              </div>
              <div className="relative" style={{ width: cols.getTotalSize() }}>
                {cols.getVirtualItems().map((vc) => {
                  const col = columns[vc.index]!;
                  const v = row?.[vc.index];
                  const isNull = row && v === null;
                  // Data mentah ditampilkan tanpa pembulatan dan tanpa pemisah ribuan agar dapat diverifikasi.
                  const text = !row
                    ? ''
                    : isNull
                      ? t('data.blank')
                      : typeof v === 'number'
                        ? v.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 15 })
                        : formatValue(v ?? null, col.dataType, locale);
                  const raw = text;
                  return (
                    <div
                      key={vc.key}
                      role="gridcell"
                      className={`absolute top-0 truncate border-r border-[var(--border)] px-2 leading-[28px] ${isNumericType(col.dataType) ? 'text-right tabular-nums' : ''} ${
                        isNull ? 'italic text-[var(--text-muted)]' : ''
                      } ${!row ? 'animate-pulse bg-[var(--hover)]' : ''}`}
                      style={{ left: vc.start, width: vc.size }}
                      title={raw}
                    >
                      {text}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
