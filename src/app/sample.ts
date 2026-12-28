import reportJson from '../../samples/contoh-penjualan.nusabi.json';
import kalenderUrl from '../../samples/kalender.csv?url';
import penjualanUrl from '../../samples/penjualan.csv?url';
import produkUrl from '../../samples/produk.csv?url';
import targetBulananUrl from '../../samples/target_bulanan.csv?url';
import tokoMentahUrl from '../../samples/toko_mentah.csv?url';
import { fetchAgain } from '../engine/again';
import { migrateReport } from '../report/migrate';
import { validateReport, type ReportFile } from '../report/serialize';

/**
 * Laporan contoh beserta file CSV sumbernya (dibundel sebagai aset statis same-origin).
 * Toko dan Target dimuat dari versi mentah lalu dibersihkan oleh langkah transformasi.
 */
export function sampleReport(): ReportFile {
  return validateReport(migrateReport(structuredClone(reportJson)));
}

const FILES: Array<[string, string]> = [
  ['penjualan.csv', penjualanUrl],
  ['target_bulanan.csv', targetBulananUrl],
  ['kalender.csv', kalenderUrl],
  ['produk.csv', produkUrl],
  ['toko_mentah.csv', tokoMentahUrl],
];

export async function sampleFiles(): Promise<File[]> {
  return Promise.all(
    FILES.map(async ([name, url]) => {
      const res = await fetchAgain(url);
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      return new File([await res.blob()], name, { type: 'text/csv' });
    }),
  );
}
