import type { QueryEngine, QueryResult } from './result';

/**
 * Mesin di server NusaBI: SQL yang sama dikirim ke server, dan hasilnya kembali dalam bentuk yang sama. Browser tidak memuat
 * data maupun mesinnya, sehingga laporan atas ratusan juta baris terbuka secepat laporan kecil.
 */
export function remoteEngine(ask: (sql: string) => Promise<{ result: QueryResult; data: string | null }>, onNewData: () => void): QueryEngine {
  let seen: string | null = null;
  return {
    async query(sql) {
      const { result, data } = await ask(sql);
      // Data diperbarui di server saat halaman terbuka: semua grafik dihitung ulang supaya tidak bercampur.
      if (seen !== null && data !== null && data !== seen) queueMicrotask(onNewData);
      seen = data ?? seen;
      return result;
    },
  };
}
