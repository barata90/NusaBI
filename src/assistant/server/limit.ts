/**
 * Pembatas permintaan per alamat, supaya satu pengunjung tidak menghabiskan kuota kunci milik situs. Hitungannya ada di memori
 * instans fungsi: cukup untuk menahan pemakaian berlebihan, bukan jaminan yang persis (setiap instans menghitung sendiri).
 * Permintaan dengan kunci milik pengguna sendiri tidak dihitung.
 */

export type Limiter = (request: Request) => boolean;

/** Satu giliran pengguna dapat memakai sampai 24 langkah model (MAX_STEPS). */
const MAX = 80;
const WINDOW_MS = 10 * 60_000;
const MAX_ADDRESSES = 5000;

/** Alamat pemohon menurut hosting: Cloudflare, lalu Vercel dan proksi lain. */
function addressOf(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
}

export function createLimiter({ max = MAX, windowMs = WINDOW_MS, now = Date.now }: { max?: number; windowMs?: number; now?: () => number } = {}): Limiter {
  const seen = new Map<string, { count: number; until: number }>();
  return (request) => {
    const address = addressOf(request);
    if (!address) return true;
    const at = now();
    if (seen.size > MAX_ADDRESSES) for (const [k, v] of seen) if (v.until <= at) seen.delete(k);
    const entry = seen.get(address);
    if (!entry || entry.until <= at) {
      seen.set(address, { count: 1, until: at + windowMs });
      return true;
    }
    return ++entry.count <= max;
  };
}
