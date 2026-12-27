import { useMemo, useState } from 'react';
import { useUiStore, type GovernTab } from '../../app/uiStore';
import { buildLineage } from '../../govern/lineage';
import { useT, type MessageKey } from '../../i18n';
import { useModelStore } from '../../model/store';
import { withNames } from '../../report/liveText';
import { useReportStore } from '../../report/store';
import { AccessTab } from './AccessTab';
import { CatalogTab } from './CatalogTab';
import { LineageTab } from './LineageTab';
import { QualityTab } from './QualityTab';

const TABS: Array<{ id: GovernTab; label: MessageKey }> = [
  { id: 'quality', label: 'gov.quality' },
  { id: 'catalog', label: 'gov.catalog' },
  { id: 'lineage', label: 'gov.lineage' },
  { id: 'access', label: 'gov.access' },
];

/** Tata kelola (Sub-fase 4B): dapat dipercaya atau tidak, apa artinya, dari mana asalnya, dan siapa yang boleh melihat. */
export function GovernView() {
  const t = useT();
  const tab = useUiStore((s) => s.governTab);
  const setTab = useUiStore((s) => s.setGovernTab);
  const tables = useModelStore((s) => s.tables);
  const relationships = useModelStore((s) => s.relationships);
  const measures = useModelStore((s) => s.measures);
  const pages = useReportStore((s) => s.pages);
  const [picked, setPicked] = useState('');
  const lineage = useMemo(() => buildLineage({ tables, relationships, measures }, pages, (v) => {
    const f = v.fields.values?.[0];
    const measure = (v.type === 'card' || v.type === 'kpi') && f?.kind === 'measure' ? measures.find((m) => m.id === f.measureId)?.name : undefined;
    return withNames(v.title?.trim() || measure || v.options.text?.heading || t(`vt.${v.type}`));
  }), [tables, relationships, measures, pages, t]);
  return (
    <div className="flex h-full flex-col bg-[var(--surface)]" data-testid="govern-view">
      <div role="tablist" aria-label={t('nav.govern')} className="flex shrink-0 gap-1 border-b border-[var(--border)] px-3 pt-2">
        {TABS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => setTab(x.id)}
            className={`-mb-px border-b-[3px] px-3 py-2 text-sm font-semibold ${tab === x.id ? 'border-[var(--accent)] text-[var(--text-primary)]' : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
            data-testid={`govern-${x.id}`}
          >
            {t(x.label)}
          </button>
        ))}
      </div>
      {tables.length === 0 ? (
        <p className="p-6 text-sm text-[var(--text-secondary)]">{t('gov.noTables')}</p>
      ) : tab === 'quality' ? (
        <QualityTab />
      ) : tab === 'catalog' ? (
        <CatalogTab
          lineage={lineage}
          onFollow={(id) => {
            setPicked(id);
            setTab('lineage');
          }}
        />
      ) : tab === 'lineage' ? (
        <LineageTab lineage={lineage} picked={picked} onPick={setPicked} />
      ) : (
        <AccessTab />
      )}
    </div>
  );
}
