import { useEffect } from 'react';
import { useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';

const TOAST_STYLE: Record<string, { icon: IconName; cls: string }> = {
  info: { icon: 'info', cls: 'border-[var(--border-strong)]' },
  success: { icon: 'check', cls: 'border-[var(--accent)]' },
  warning: { icon: 'alert', cls: 'border-[var(--warning-text)]' },
  error: { icon: 'alert', cls: 'border-[var(--danger)]' },
};

/** Notifikasi, dialog konfirmasi, dan indikator proses yang dipakai seluruh aplikasi. */
export function Overlays() {
  const t = useT();
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  const confirm = useUiStore((s) => s.confirm);
  const closeConfirm = useUiStore((s) => s.closeConfirm);
  const busy = useUiStore((s) => s.busy);
  const busyCancel = useUiStore((s) => s.busyCancel);
  // T32: proses yang dapat dibatalkan juga berhenti dengan Escape.
  useEffect(() => {
    if (!busyCancel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        busyCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busyCancel]);

  return (
    <>
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite" role="status">
        {toasts.map((toast) => {
          const style = TOAST_STYLE[toast.kind]!;
          return (
            <div key={toast.id} className={`card pointer-events-auto flex items-start gap-2 border-l-4 p-3 shadow-lg ${style.cls}`}>
              <Icon name={style.icon} className="mt-0.5 shrink-0" />
              <p className="flex-1 text-sm break-words">{toast.message}</p>
              <button type="button" className="icon-btn shrink-0" onClick={() => dismiss(toast.id)} aria-label={t('common.dismiss')}>
                <Icon name="x" size={16} />
              </button>
            </div>
          );
        })}
      </div>
      {confirm && (
        <Dialog
          title={t('common.confirm')}
          onClose={() => closeConfirm(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => closeConfirm(false)}>
                {t('common.cancel')}
              </button>
              <button type="button" className={`btn ${confirm.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => closeConfirm(true)} data-autofocus>
                {confirm.danger ? t('common.delete') : t('common.confirm')}
              </button>
            </>
          }
        >
          <p className="text-sm">{confirm.message}</p>
        </Dialog>
      )}
      {busy && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/30" role="alert" aria-busy="true" data-testid="busy-overlay">
          <div className="card flex items-center gap-3 px-5 py-4 shadow-xl">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
            <span className="text-sm">{busy}</span>
            {busyCancel && (
              <button type="button" className="btn ml-2 h-8 px-3 text-sm" onClick={busyCancel} data-testid="busy-cancel" autoFocus>
                {t('common.cancelProcess')}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
