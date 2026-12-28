/** Jeda sebelum mencoba lagi (milidetik). Sesudah yang terakhir, galatnya diteruskan. */
const WAITS = [500, 1500, 4000];

/** Mengulang pekerjaan yang gagal karena jaringan: mengambil berkas atau kode yang belum sampai. */
export async function again<T>(work: () => Promise<T>, waits: number[] = WAITS): Promise<T> {
  for (const ms of waits) {
    try {
      return await work();
    } catch {
      await new Promise((done) => setTimeout(done, ms));
    }
  }
  return work();
}

/** Jawaban yang dapat berubah sebentar lagi: servernya sibuk, membatasi, atau sedang memeriksa pengunjungnya. */
const PASSING = new Set([403, 408, 425, 429, 500, 502, 503, 504]);

/** `fetch` yang mencoba lagi. Alamat yang memang tidak ada (404) langsung dikembalikan, begitu juga jawaban terakhir yang tetap menolak. */
export async function fetchAgain(url: string, waits?: number[]): Promise<Response> {
  let refused: Response | null = null;
  try {
    return await again(async () => {
      refused = null;
      const response = await fetch(url);
      if (!PASSING.has(response.status)) return response;
      refused = response;
      throw new Error(`HTTP ${response.status}`);
    }, waits);
  } catch (e) {
    if (refused) return refused;
    throw e;
  }
}

/**
 * Kode yang dimuat belakangan. Jedanya lebih pendek: sebagian browser (misalnya Chrome 153) menyimpan kegagalan sebuah alamat selama
 * halamannya terbuka, sehingga di sana hanya memuat ulang halamannya yang menolong (lihat `reloadOnce`).
 */
export const code = <M>(get: () => Promise<M>): Promise<M> => again(get, [400, 1200]);
