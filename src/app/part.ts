import { again } from '../engine/again';
import { t } from '../i18n';
import { toast } from './uiStore';

/** Kode untuk satu perintah, misalnya ekspor, diambil saat pertama kali dipakai. Bila tetap tidak sampai, orangnya diberi tahu. */
export async function part<T>(get: () => Promise<T>): Promise<T | null> {
  try {
    return await again(get);
  } catch {
    toast('error', t('boundary.part'));
    return null;
  }
}
