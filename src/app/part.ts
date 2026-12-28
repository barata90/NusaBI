import { code } from '../engine/again';
import { t } from '../i18n';
import { toast } from './uiStore';

/** Kode untuk satu perintah, misalnya ekspor, diambil saat pertama kali dipakai. Bila tetap tidak sampai, orangnya diberi tahu. */
export async function part<T>(get: () => Promise<T>): Promise<T | null> {
  try {
    return await code(get);
  } catch {
    toast('error', t('boundary.part'));
    return null;
  }
}

/**
 * Memuat ulang halamannya, paling sering sekali semenit (catatannya sama dengan public/start.js). Dipakai saat membaca: tidak ada yang
 * belum tersimpan, dan alamatnya menyimpan halaman yang sedang terbuka.
 */
export function reloadOnce(): void {
  try {
    if (Date.now() - Number(sessionStorage.getItem('nusabi.start') ?? 0) < 60_000) return;
    sessionStorage.setItem('nusabi.start', String(Date.now()));
  } catch {
    return;
  }
  location.reload();
}
