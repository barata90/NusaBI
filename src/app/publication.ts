import type { Lang } from '../i18n';

/**
 * Laporan terbitan. Bila `publish.json` ada di folder aplikasi, laporan yang disebutnya langsung dibuka
 * dalam mode baca dengan kepala halaman ringkas (lihat ReaderShell). Pembaca dapat membukanya di
 * penyunting; perubahan mereka tidak menyentuh berkas terbitan.
 */
export interface Publication {
  report: string;
  title: string;
  lang?: Lang;
  home?: { label: string; href: string };
}

/** Berkas laporan harus berada di situs yang sama: alamat dengan protokol atau host ditolak. */
export function isPublication(raw: unknown): raw is Publication {
  const p = raw as Publication | null;
  return typeof p === 'object' && p !== null && typeof p.title === 'string' && typeof p.report === 'string' && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(p.report);
}
