import reportJson from '../../samples/contoh-penjualan.nusabi.json';
import kalenderUrl from '../../samples/kalender.csv?url';
import penjualanUrl from '../../samples/penjualan.csv?url';
import produkUrl from '../../samples/produk.csv?url';
import targetUrl from '../../samples/target.csv?url';
import tokoUrl from '../../samples/toko.csv?url';
import { migrateReport } from '../report/migrate';
import { validateReport, type ReportFile } from '../report/serialize';

/** Laporan contoh beserta file CSV sumbernya (dibundel sebagai aset statis same-origin). */
export function sampleReport(): ReportFile {
  return validateReport(migrateReport(structuredClone(reportJson)));
}

const FILES: Array<[string, string]> = [
  ['penjualan.csv', penjualanUrl],
  ['target.csv', targetUrl],
  ['kalender.csv', kalenderUrl],
  ['produk.csv', produkUrl],
  ['toko.csv', tokoUrl],
];

export async function sampleFiles(): Promise<File[]> {
  return Promise.all(
    FILES.map(async ([name, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      return new File([await res.blob()], name, { type: 'text/csv' });
    }),
  );
}
