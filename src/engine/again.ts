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

/** Nomor permintaan ulang. Tidak pernah berulang, karena alamat yang sudah pernah gagal tidak berguna lagi. */
let asked = 0;

/** Alamat berkas yang disebut galatnya, dengan nomor baru di belakangnya. Safari tidak menyebut alamatnya. */
function freshAddress(e: unknown): string | null {
  const url = /https?:\/\/[^\s?'"]+\.js/.exec(e instanceof Error ? e.message : '')?.[0];
  return url && new URL(url).origin === location.origin ? `${url}?again=${++asked}` : null;
}

/**
 * Kode yang dimuat belakangan. Sebagian browser (misalnya Chrome 153) menyimpan kegagalan sebuah alamat selama halamannya terbuka,
 * sehingga alamat yang sama tidak pernah diminta lagi. Percobaan berikutnya memakai alamat yang sedikit berbeda.
 */
export function code<M>(get: () => Promise<M>): Promise<M> {
  let fresh: string | null = null;
  return again(async () => {
    try {
      return await (fresh ? (import(/* @vite-ignore */ fresh) as Promise<M>) : get());
    } catch (e) {
      fresh = freshAddress(e);
      throw e;
    }
  });
}
