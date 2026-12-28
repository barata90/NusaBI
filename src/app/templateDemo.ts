import apbdUrl from '../../datasets/terbuka/keuangan-daerah-world-bank/realisasi_apbd.csv?url';
import indicatorsUrl from '../../datasets/terbuka/keuangan-daerah-world-bank/indicators.csv?url';
import retailUrl from '../../datasets/terbuka/penjualan-online-retail-uci/transaksi.csv?url';
import flowsUrl from '../../datasets/terbuka/persediaan-minyak-eia/weekly_flows.csv?url';
import openingUrl from '../../datasets/terbuka/persediaan-minyak-eia/opening_stocks.csv?url';
import productsUrl from '../../datasets/terbuka/persediaan-minyak-eia/products.csv?url';
import { fetchAgain } from '../engine/again';

/**
 * Berkas dataset demo template (aset statis same-origin), dimuat malas oleh tombol "Coba dengan data contoh".
 * Kunci = path di `TemplateDef.demo.files`; test memastikan setiap path template punya URL di sini.
 */
export const DEMO_URLS: Record<string, string> = {
  'datasets/terbuka/penjualan-online-retail-uci/transaksi.csv': retailUrl,
  'datasets/terbuka/keuangan-daerah-world-bank/realisasi_apbd.csv': apbdUrl,
  'datasets/terbuka/keuangan-daerah-world-bank/indicators.csv': indicatorsUrl,
  'datasets/terbuka/persediaan-minyak-eia/weekly_flows.csv': flowsUrl,
  'datasets/terbuka/persediaan-minyak-eia/opening_stocks.csv': openingUrl,
  'datasets/terbuka/persediaan-minyak-eia/products.csv': productsUrl,
};

export async function demoFiles(paths: string[]): Promise<File[]> {
  return Promise.all(
    paths.map(async (path) => {
      const url = DEMO_URLS[path];
      const name = path.split('/').pop()!;
      if (!url) throw new Error(`${name}: tidak ada di daftar aset demo`);
      const res = await fetchAgain(url);
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      return new File([await res.blob()], name, { type: 'text/csv' });
    }),
  );
}
