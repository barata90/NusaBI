import { useT } from '../i18n';

/** Tanda bahwa sebuah kalimat ditulis otomatis dari angka, dan berubah setiap kali pembaca mengeklik atau menyaring. */
export function AutoBadge({ changed }: { changed?: string }) {
  const t = useT();
  return (
    <span key={changed} className="auto-badge" title={t('auto.title')} data-testid="auto-badge">
      {t('auto.badge')}
    </span>
  );
}
