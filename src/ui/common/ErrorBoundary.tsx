import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { saveReport } from '../../app/actions';
import { canUndo, undo } from '../../app/history';
import { reloadOnce } from '../../app/part';
import { usePublishStore } from '../../app/publish';
import { useUiStore } from '../../app/uiStore';
import { t as translate, useT } from '../../i18n';
import { Icon } from './Icon';
import { askAgain, isMissingPart } from './later';

/**
 * Error boundary (T24, T30). Galat saat render tidak lagi mengosongkan seluruh aplikasi:
 *
 * - `visual`: hanya bingkai visual itu yang menampilkan pesan; halaman dan visual lain tetap berjalan.
 * - `panel`: tampilan (Laporan/Data/Model) atau dialog; header, navigasi, dan simpan tetap tersedia.
 * - `app`: lapis terakhir di akar; menawarkan simpan laporan langsung (store model dan laporan tidak
 *   ikut rusak karena galat render tidak mengubahnya), coba lagi, dan muat ulang.
 *
 * Boundary kembali ke keadaan normal saat salah satu `resetKeys` berubah (mis. konfigurasi visual
 * diubah atau tampilan diganti) atau saat pengguna memilih "Coba lagi".
 */
export type BoundaryScope = 'app' | 'panel' | 'visual';

interface Props {
  scope: BoundaryScope;
  /** Nama bagian yang gagal untuk pesan (mis. judul visual). */
  label?: string;
  resetKeys?: readonly unknown[];
  /** Dipanggil saat pengguna memilih "Tutup"/"Coba lagi" sebelum boundary dipulihkan. */
  onReset?(): void;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Tetap dicatat di konsol agar dapat dilaporkan; antarmuka menampilkan pesan pemulihan.
    console.error(`[NusaBI] galat render (${this.props.scope})`, error, info.componentStack);
  }

  override componentDidUpdate(prev: Props): void {
    if (!this.state.error) return;
    const a = prev.resetKeys ?? [];
    const b = this.props.resetKeys ?? [];
    if (a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]))) this.setState({ error: null });
  }

  private reset = () => {
    askAgain();
    this.props.onReset?.();
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.scope === 'visual') return <VisualFallback error={error} label={this.props.label} onRetry={this.reset} />;
    if (this.props.scope === 'panel') return <PanelFallback error={error} onRetry={this.reset} />;
    return <AppFallback error={error} onRetry={this.reset} />;
  }
}

/**
 * Kode yang tidak sampai saat sebuah laporan dibaca: halamannya dimuat ulang sendiri, sekali. Saat menyusun tidak, karena laporannya
 * dapat belum tersimpan.
 */
function useReload(error: Error): boolean {
  const reload = isMissingPart(error) && usePublishStore.getState().status === 'ready';
  useEffect(() => {
    if (reload) reloadOnce();
  }, [reload]);
  return reload;
}

function Details({ error }: { error: Error }) {
  const t = useT();
  return (
    <details className="mt-2 text-xs text-[var(--text-muted)]">
      <summary className="cursor-pointer">{t('boundary.details')}</summary>
      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{error.message}</pre>
    </details>
  );
}

function VisualFallback({ error, label, onRetry }: { error: Error; label?: string; onRetry(): void }) {
  const t = useT();
  const late = isMissingPart(error);
  const reading = useReload(error);
  return (
    <div role="alert" className="flex h-full flex-col items-start justify-center gap-1 overflow-auto p-3 text-sm" data-testid="visual-boundary">
      <p className="flex items-center gap-1.5 font-medium text-[var(--danger)]">
        <Icon name="alert" size={16} />
        {late ? t('boundary.partVisual') : label ? t('boundary.visualNamed', { name: label }) : t('boundary.visual')}
      </p>
      <p className="text-xs text-[var(--text-muted)]">{late ? `${t('boundary.part')}${reading ? '' : ` ${t('boundary.partEdit')}`}` : t('boundary.visualHint')}</p>
      {/* Menekan tombolnya tidak ikut memilih visualnya: bingkai yang digambar ulang di antara tekan dan lepas membatalkan kliknya. */}
      <button type="button" className="btn h-7 px-2 text-xs" onMouseDown={(e) => e.stopPropagation()} onClick={reading ? () => location.reload() : onRetry}>
        {t('boundary.retry')}
      </button>
      {!late && <Details error={error} />}
    </div>
  );
}

function PanelFallback({ error, onRetry }: { error: Error; onRetry(): void }) {
  const t = useT();
  useReload(error);
  const undoable = canUndo();
  return (
    <div role="alert" className="m-6 max-w-2xl rounded-lg border border-[var(--danger)] bg-[var(--surface)] p-5" data-testid="panel-boundary">
      <p className="flex items-center gap-2 text-base font-semibold text-[var(--danger)]">
        <Icon name="alert" size={18} />
        {t('boundary.panel')}
      </p>
      <p className="mt-1 text-sm">{t('boundary.panelHint')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={onRetry} data-testid="boundary-retry">
          {t('boundary.retry')}
        </button>
        {undoable && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              void undo().then(onRetry);
            }}
          >
            {t('boundary.undo')}
          </button>
        )}
        <button type="button" className="btn" onClick={() => useUiStore.getState().setSaveOpen(true)}>
          {t('boundary.save')}
        </button>
      </div>
      <Details error={error} />
    </div>
  );
}

function AppFallback({ error, onRetry }: { error: Error; onRetry(): void }) {
  // Di lapis akar, hook i18n dapat ikut bermasalah; pakai fungsi terjemahan biasa.
  const t = translate;
  useReload(error);
  return (
    <div role="alert" className="mx-auto mt-16 max-w-xl rounded-lg border border-[var(--danger)] bg-[var(--surface)] p-6" data-testid="app-boundary">
      <p className="text-lg font-semibold text-[var(--danger)]">{t('boundary.app')}</p>
      <p className="mt-2 text-sm">{t('boundary.appHint')}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => void saveReport(t('boundary.recoveryName'), true)}>
          {t('boundary.saveNow')}
        </button>
        <button type="button" className="btn" onClick={onRetry}>
          {t('boundary.retry')}
        </button>
        <button type="button" className="btn" onClick={() => window.location.reload()}>
          {t('boundary.reload')}
        </button>
      </div>
      <details className="mt-3 text-xs text-[var(--text-muted)]">
        <summary className="cursor-pointer">{t('boundary.details')}</summary>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{error.message}</pre>
      </details>
    </div>
  );
}
