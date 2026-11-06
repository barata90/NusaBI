import { useState } from 'react';
import { createDerivedTable } from '../../app/actions';
import { useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { Dialog } from '../common/Dialog';

/** Membuat tabel turunan (referensi hasil akhir tabel lain) lalu membuka editor transformasinya. */
export function DerivedTableDialog({ onClose }: { onClose(): void }) {
  const t = useT();
  const tables = useModelStore((s) => s.tables);
  const openTransform = useUiStore((s) => s.openTransform);
  const [baseId, setBaseId] = useState(tables[0]?.id ?? '');
  const base = tables.find((x) => x.id === baseId);
  const [name, setName] = useState(base ? `${base.name} (turunan)` : '');
  const taken = tables.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  const error = !name.trim() ? t('import.nameEmpty') : taken ? t('import.nameTaken') : null;

  const create = async () => {
    const meta = await createDerivedTable(baseId, name.trim());
    if (meta) {
      openTransform(meta.id);
      onClose();
    }
  };

  return (
    <Dialog
      title={t('transform.derivedTitle')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!!error || !base} onClick={() => void create()} data-testid="derived-create">
            {t('transform.create')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-[var(--text-secondary)]">{t('transform.derivedHint')}</p>
        <div>
          <label className="label" htmlFor="derived-base">
            {t('transform.derivedBase')}
          </label>
          <select
            id="derived-base"
            className="input h-9"
            value={baseId}
            onChange={(e) => {
              setBaseId(e.target.value);
              const next = tables.find((x) => x.id === e.target.value);
              if (next) setName(`${next.name} (turunan)`);
            }}
          >
            {tables.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="derived-name">
            {t('import.tableName')}
          </label>
          <input id="derived-name" className="input h-9" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!error} data-autofocus />
          {error && <p className="mt-1 text-xs text-[var(--danger)]">{error}</p>}
        </div>
      </div>
    </Dialog>
  );
}
