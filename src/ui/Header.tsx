import { useEffect, useRef, useState } from 'react';
import { exportPage, loadSample, newReport, openReportFile } from '../app/actions';
import { useUiStore } from '../app/uiStore';
import { getEngineStatus, subscribeEngineStatus, type EngineStatus } from '../engine/duckdb';
import { LANGS, useLangStore, useT } from '../i18n';
import { useReportStore } from '../report/store';
import type { PaletteId } from '../report/types';
import { PALETTE_IDS, PALETTES } from '../visuals/theme';
import { Icon } from './common/Icon';
import { Menu } from './common/Menu';

function useEngineStatus(): EngineStatus {
  const [status, setStatus] = useState(getEngineStatus());
  useEffect(() => subscribeEngineStatus(setStatus), []);
  return status;
}

export function Header() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const setLang = useLangStore((s) => s.setLang);
  const theme = useReportStore((s) => s.theme);
  const setTheme = useReportStore((s) => s.setTheme);
  const setSaveOpen = useUiStore((s) => s.setSaveOpen);
  const enqueue = useUiStore((s) => s.enqueueImports);
  const setView = useUiStore((s) => s.setView);
  const status = useEngineStatus();
  const openInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
      <div className="flex items-center gap-2 pr-2">
        <img src="/favicon.svg" alt="" className="h-7 w-7" />
        <span className="text-base font-semibold tracking-tight">NusaBI</span>
      </div>
      <Menu
        label={t('file.menu')}
        trigger={
          <>
            {t('file.menu')} <Icon name="chevronDown" size={14} />
          </>
        }
        items={[
          { label: t('file.new'), onSelect: () => void newReport(), icon: <Icon name="file" size={16} /> },
          { label: t('file.open'), onSelect: () => openInput.current?.click(), icon: <Icon name="folder" size={16} /> },
          { label: t('file.save'), onSelect: () => setSaveOpen(true), icon: <Icon name="save" size={16} /> },
          'separator',
          { label: t('file.import'), onSelect: () => importInput.current?.click(), icon: <Icon name="upload" size={16} /> },
          { label: t('file.sample'), onSelect: () => void loadSample(), icon: <Icon name="report" size={16} /> },
          'separator',
          { label: t('file.exportPng'), onSelect: () => void exportPage('png'), icon: <Icon name="image" size={16} /> },
          { label: t('file.exportPdf'), onSelect: () => void exportPage('pdf'), icon: <Icon name="download" size={16} /> },
        ]}
      />
      <input
        ref={openInput}
        type="file"
        accept=".json,application/json"
        className="hidden"
        data-testid="open-report-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openReportFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={importInput}
        type="file"
        multiple
        accept=".csv,.tsv,.txt,.xlsx,.xlsm,.parquet,.json,.ndjson,.jsonl"
        className="hidden"
        data-testid="import-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) {
            enqueue(files);
            setView('data');
          }
          e.target.value = '';
        }}
      />
      <div className="flex-1" />
      <EngineBadge status={status} />
      <label className="sr-only" htmlFor="palette-select">
        {t('theme.palette')}
      </label>
      <div className="flex items-center gap-1.5">
        <span className="flex gap-0.5" aria-hidden="true">
          {PALETTES[theme.paletteId][theme.mode].slice(0, 4).map((c) => (
            <span key={c} className="h-3 w-3 rounded-full" style={{ background: c }} />
          ))}
        </span>
        <select
          id="palette-select"
          className="input h-8 w-auto"
          value={theme.paletteId}
          onChange={(e) => setTheme({ paletteId: e.target.value as PaletteId })}
          title={t('theme.palette')}
        >
          {PALETTE_IDS.map((id) => (
            <option key={id} value={id}>
              {t(`palette.${id}`)}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className="icon-btn h-8 w-8"
        onClick={() => setTheme({ mode: theme.mode === 'dark' ? 'light' : 'dark' })}
        aria-label={t('theme.toggle')}
        title={t('theme.toggle')}
      >
        <Icon name={theme.mode === 'dark' ? 'sun' : 'moon'} />
      </button>
      <label className="sr-only" htmlFor="lang-select">
        {t('lang.label')}
      </label>
      <select id="lang-select" className="input h-8 w-auto" value={lang} onChange={(e) => setLang(e.target.value as 'id' | 'en')} title={t('lang.label')}>
        {LANGS.map((l) => (
          <option key={l.code} value={l.code}>
            {l.code.toUpperCase()}
          </option>
        ))}
      </select>
    </header>
  );
}

function EngineBadge({ status }: { status: EngineStatus }) {
  const t = useT();
  let text = '';
  let dot = 'bg-[var(--text-muted)]';
  if (status.state === 'loading') {
    text = t('engine.loading', { pct: Math.round(status.progress * 100) });
    dot = 'bg-amber-500 animate-pulse';
  } else if (status.state === 'ready') {
    text = t('engine.ready', { version: status.version });
    dot = 'bg-emerald-500';
  } else if (status.state === 'error') {
    text = t('engine.error', { message: status.message });
    dot = 'bg-red-500';
  }
  if (!text) return null;
  return (
    <span className="hidden items-center gap-1.5 text-xs text-[var(--text-muted)] md:inline-flex" title={t('engine.privacy')} data-testid="engine-status" data-state={status.state}>
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </span>
  );
}
