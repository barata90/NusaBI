import { useRoleStore, viewAsRole } from '../../app/role';
import { useT } from '../../i18n';

/** Pengingat bahwa laporan sedang dilihat sebagai sebuah peran. */
export function RoleBanner() {
  const t = useT();
  const role = useRoleStore((s) => s.role);
  if (!role) return null;
  return (
    <div className="flex shrink-0 items-center gap-3 bg-[var(--warning-soft)] px-4 py-1.5 text-sm font-medium text-[var(--warning-text)]" role="status" data-testid="role-banner">
      {t('acc.viewing', { name: role.name })}
      <button type="button" className="font-bold underline underline-offset-2" onClick={() => void viewAsRole(null)}>
        {t('acc.stop')}
      </button>
    </div>
  );
}
