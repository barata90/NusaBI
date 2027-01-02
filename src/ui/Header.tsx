import { useEffect, useRef, useState } from 'react';
import { compareWithFile, exportPage, handleDroppedFiles, loadSample, newReport, openReportFile, rereadTables } from '../app/actions';
import { redo, undo, useHistoryStore } from '../app/history';
import { part } from '../app/part';
import { setTeamDialog, useTeamStore } from '../app/team';
import { useUiStore, type ReportMode } from '../app/uiStore';
import { getEngineStatus, subscribeEngineStatus, type EngineStatus } from '../engine/duckdb';
import { LANGS, useLangStore, useT } from '../i18n';
import { useModelStore } from '../model/store';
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

/** Penulis PowerPoint dan Excel dimuat saat pertama kali dipakai. */
const office = (kind: 'pptx' | 'xlsx', scope: 'page' | 'all') => {
  useUiStore.getState().setView('report');
  void part(() => import('../app/office')).then((m) => m?.exportOffice(kind, scope));
};

export function Header() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const setLang = useLangStore((s) => s.setLang);
  const theme = useReportStore((s) => s.theme);
  const setTheme = useReportStore((s) => s.setTheme);
  const setSaveOpen = useUiStore((s) => s.setSaveOpen);
  const setTemplateOpen = useUiStore((s) => s.setTemplateOpen);
  const setAssistantOpen = useUiStore((s) => s.setAssistantOpen);
  const assistantOpen = useUiStore((s) => s.assistantOpen);
  const status = useEngineStatus();
  // Di Beranda dan Proyek belum ada halaman yang disusun, jadi tombol penyusunannya tidak ikut tampil.
  const composing = useUiStore((s) => s.view !== 'home' && s.view !== 'projects');
  const onServer = useTeamStore((s) => s.me !== null);
  const fromDatabase = useModelStore((s) => s.tables.some((x) => x.source.format === 'database'));
  const openInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const compareInput = useRef<HTMLInputElement>(null);

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
      <div className="flex items-center gap-2 pr-2">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-7 w-7" />
        <span className="text-base font-semibold tracking-tight">NusaBI</span>
        {onServer && (
          <a href="/" className="text-sm whitespace-nowrap underline underline-offset-2">
            {t('team.home.all')}
          </a>
        )}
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
          ...(onServer ? [{ label: t('team.publish.menu'), onSelect: () => setTeamDialog('publish'), icon: <Icon name="arrowUp" size={16} /> }] : []),
          { label: t('cmpv.menu'), onSelect: () => compareInput.current?.click(), icon: <Icon name="copy" size={16} /> },
          'separator',
          { label: t('file.import'), onSelect: () => importInput.current?.click(), icon: <Icon name="upload" size={16} /> },
          ...(onServer
            ? [
                { label: t('team.db.menu'), onSelect: () => setTeamDialog('database'), icon: <Icon name="table" size={16} /> },
                { label: t('team.db.rereadAll'), onSelect: () => void rereadTables(), icon: <Icon name="sync" size={16} />, disabled: !fromDatabase },
              ]
            : []),
          { label: t('file.sample'), onSelect: () => void loadSample(), icon: <Icon name="report" size={16} /> },
          { label: t('file.template'), onSelect: () => setTemplateOpen(true), icon: <Icon name="wand" size={16} /> },
          'separator',
          { label: t('file.exportPng'), onSelect: () => void exportPage('png'), icon: <Icon name="image" size={16} /> },
          { label: t('file.exportPdf'), onSelect: () => void exportPage('pdf'), icon: <Icon name="download" size={16} /> },
          { label: t('out.pptxPage'), onSelect: () => office('pptx', 'page'), icon: <Icon name="download" size={16} /> },
          { label: t('out.pptxAll'), onSelect: () => office('pptx', 'all'), icon: <Icon name="download" size={16} /> },
          { label: t('out.xlsxPage'), onSelect: () => office('xlsx', 'page'), icon: <Icon name="download" size={16} /> },
          { label: t('out.xlsxAll'), onSelect: () => office('xlsx', 'all'), icon: <Icon name="download" size={16} /> },
          { label: t('out.powerbi'), onSelect: () => void part(() => import('../app/office')).then((m) => m?.exportPowerBi()), icon: <Icon name="download" size={16} /> },
          { label: t('out.dbt'), onSelect: () => void part(() => import('../app/office')).then((m) => m?.exportDbt()), icon: <Icon name="download" size={16} /> },
          { label: t('out.summary'), onSelect: () => void part(() => import('../app/office')).then((m) => m?.copySummary()), icon: <Icon name="copy" size={16} /> },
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
        ref={compareInput}
        type="file"
        accept=".json,application/json"
        className="hidden"
        data-testid="compare-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void compareWithFile(f);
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
          // Jalur yang sama dengan seret-lepas: berkas yang tidak didukung (mis. .xls lama, gambar) ditolak
          // dengan notifikasi sebelum masuk antrean impor (T30). Pemilih berkas dapat beralih ke "Semua berkas".
          const files = Array.from(e.target.files ?? []);
          if (files.length) handleDroppedFiles(files);
          e.target.value = '';
        }}
      />
      {composing && (
        <>
          <HistoryButtons />
          <ModeToggle />
          <TourButton />
        </>
      )}
      <button type="button" className="btn h-8" onClick={() => setAssistantOpen(!assistantOpen)} aria-pressed={assistantOpen} data-testid="open-assistant">
        <Icon name="vInsight" size={16} /> {t('header.assistant')}
      </button>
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

/** Tombol Urungkan/Ulangi dengan nama perubahan di tooltip. */
function HistoryButtons() {
  const t = useT();
  const last = useHistoryStore((s) => s.past[s.past.length - 1]?.kind ?? null);
  const next = useHistoryStore((s) => s.future[s.future.length - 1]?.kind ?? null);
  const busy = useUiStore((s) => s.busy !== null);
  const undoLabel = last ? t('history.undoWhat', { what: t(`history.kind.${last}`) }) : t('history.undo');
  const redoLabel = next ? t('history.redoWhat', { what: t(`history.kind.${next}`) }) : t('history.redo');
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label={t('history.group')}>
      <button
        type="button"
        className="icon-btn h-8 w-8"
        disabled={!last || busy}
        onClick={() => void undo()}
        aria-label={undoLabel}
        title={`${undoLabel} (Ctrl+Z)`}
        aria-keyshortcuts="Control+Z Meta+Z"
        data-testid="undo"
      >
        <Icon name="undo" />
      </button>
      <button
        type="button"
        className="icon-btn h-8 w-8"
        disabled={!next || busy}
        onClick={() => void redo()}
        aria-label={redoLabel}
        title={`${redoLabel} (Ctrl+Shift+Z)`}
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        data-testid="redo"
      >
        <Icon name="redo" />
      </button>
    </div>
  );
}

/** Pengalih mode laporan: Edit (menyusun) dan Baca (tombol bekerja, tata letak terkunci). */
function ModeToggle() {
  const t = useT();
  const mode = useUiStore((s) => s.reportMode);
  const setMode = useUiStore((s) => s.setReportMode);
  const choose = (m: ReportMode) => {
    setMode(m);
    if (m === 'read') useReportStore.getState().select(null);
  };
  return (
    <div className="ml-1 flex items-center rounded-md border border-[var(--border)] p-0.5" role="group" aria-label={t('mode.label')}>
      {(['edit', 'read'] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => choose(m)}
          title={t(`mode.${m}Hint`)}
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium ${mode === m ? 'bg-[var(--selected)] text-[var(--accent-text)]' : 'text-[var(--text-secondary)] hover:bg-[var(--hover)]'}`}
          data-testid={`mode-${m}`}
        >
          <Icon name={m === 'edit' ? 'pencil' : 'eye'} size={14} />
          {t(`mode.${m}`)}
        </button>
      ))}
    </div>
  );
}

/** Panduan halaman, untuk memeriksa hasilnya atau untuk presentasi langsung dari penyunting. */
function TourButton() {
  const t = useT();
  const touring = useUiStore((s) => s.touring);
  const start = () => {
    const ui = useUiStore.getState();
    ui.setView('report');
    ui.setReportMode('read');
    useReportStore.getState().select(null);
    ui.setTouring(!touring);
  };
  return (
    <button type="button" className="btn h-8" onClick={start} aria-pressed={touring} data-testid="tour-start">
      <Icon name="play" size={14} /> {t('tour.start')}
    </button>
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
