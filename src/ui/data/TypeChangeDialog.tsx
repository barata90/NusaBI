import { useEffect, useState } from 'react';
import { changeType } from '../../app/actions';
import { browserEngine } from '../../engine/duckdb';
import { countConversionFailures } from '../../engine/import/importer';
import { DATE_FORMATS } from '../../engine/import/csv';
import { useT } from '../../i18n';
import type { Scalar } from '../../model/filters';
import type { ColumnMeta, DataType, TableMeta } from '../../model/types';
import { Dialog } from '../common/Dialog';

const TYPES: DataType[] = ['integer', 'decimal', 'text', 'boolean', 'date', 'datetime'];

/** Ganti tipe kolom dengan pratinjau jumlah nilai yang gagal dikonversi (tidak ada kehilangan diam-diam). */
export function TypeChangeDialog({ table, column, onClose }: { table: TableMeta; column: ColumnMeta; onClose(): void }) {
  const t = useT();
  const [to, setTo] = useState<DataType>(column.dataType === 'other' ? 'text' : column.dataType);
  const [dateFormat, setDateFormat] = useState('');
  const [check, setCheck] = useState<{ failures: number; sample: Scalar[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const needsFormat = (to === 'date' || to === 'datetime') && column.dataType === 'text';

  useEffect(() => {
    let cancelled = false;
    setCheck(null);
    if (to === column.dataType) return;
    countConversionFailures(browserEngine, table.sqlName, column.name, to, needsFormat && dateFormat ? dateFormat : undefined)
      .then((r) => !cancelled && setCheck(r))
      .catch(() => !cancelled && setCheck({ failures: -1, sample: [] }));
    return () => {
      cancelled = true;
    };
  }, [to, dateFormat, needsFormat, table.sqlName, column.name, column.dataType]);

  const apply = async () => {
    setBusy(true);
    await changeType(table.id, column.name, to, needsFormat && dateFormat ? dateFormat : undefined);
    setBusy(false);
    onClose();
  };

  return (
    <Dialog
      title={t('data.changeType', { column: column.name })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={to === column.dataType || busy || !check || check.failures < 0} onClick={() => void apply()}>
            {t('data.applyType')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="type-select">
            {t('profile.type')}
          </label>
          <select id="type-select" className="input h-9" value={to} onChange={(e) => setTo(e.target.value as DataType)} data-autofocus>
            {TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`type.${x}`)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{column.sqlType}</p>
        </div>
        {needsFormat && (
          <div>
            <label className="label" htmlFor="date-format">
              {t('data.sourceDateFormat')}
            </label>
            <select id="date-format" className="input h-9" value={dateFormat} onChange={(e) => setDateFormat(e.target.value)}>
              <option value="">{t('import.auto')}</option>
              {DATE_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
        )}
        {to !== column.dataType && (
          <div role="status" className="text-sm">
            {!check && <p className="text-[var(--text-muted)]">{t('data.checking')}</p>}
            {check && check.failures === 0 && <p className="text-[var(--accent-text)]">{t('data.typeNoFailures')}</p>}
            {check && check.failures > 0 && (
              <p className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]">
                {t('data.typeFailures', {
                  n: check.failures.toLocaleString(),
                  type: t(`type.${to}`),
                  sample: check.sample.map((s) => `"${String(s)}"`).join(', '),
                })}
              </p>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
