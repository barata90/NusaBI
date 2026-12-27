import type { QueryEngine, QueryResult } from './result';

export interface RemoteEngine extends QueryEngine {
  /** Data yang sekarang dipakai server, menurut jawaban lain dari server itu. */
  saw(data: string | null): void;
}

/**
 * Mesin di server NusaBI: SQL yang sama dikirim ke server, dan hasilnya kembali dalam bentuk yang sama. Browser tidak memuat
 * data maupun mesinnya, sehingga laporan atas ratusan juta baris terbuka secepat laporan kecil.
 */
export function remoteEngine(ask: (sql: string) => Promise<{ result: QueryResult; data: string | null }>, onNewData: () => void): RemoteEngine {
  let seen: string | null = null;
  // Nama data adalah waktunya, jadi jawaban lama yang datang terlambat tidak dianggap sebagai data baru.
  const saw = (data: string | null) => {
    if (data === null || (seen !== null && data <= seen)) return;
    const first = seen === null;
    seen = data;
    // Data diperbarui di server saat halaman terbuka: semua grafik dihitung ulang supaya tidak bercampur.
    if (!first) queueMicrotask(onNewData);
  };
  return {
    saw,
    async query(sql) {
      const { result, data } = await ask(sql);
      saw(data);
      return result;
    },
  };
}
