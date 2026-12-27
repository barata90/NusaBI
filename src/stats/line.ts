/** Garis lurus terbaik melalui titik (kuadrat terkecil), dan bagian keragaman yang dijelaskannya. */
export interface LineFit {
  slope: number;
  intercept: number;
  r2: number;
  n: number;
}

export function fitLine(points: Array<[number, number]>): LineFit | null {
  const n = points.length;
  if (n < 3) return null;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  let [xx, xy, yy] = [0, 0, 0];
  for (const [x, y] of points) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  if (xx === 0) return null;
  const slope = xy / xx;
  return { slope, intercept: my - slope * mx, r2: yy === 0 ? 1 : (xy * xy) / (xx * yy), n };
}

export function medianOf(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length === 0 ? NaN : s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2;
}

/** Langkah bulat untuk menyebut kemiringan garis: 1, 10, 100, … sesuai rentang sumbu. */
export const roundStep = (range: number) => (range > 0 ? 10 ** Math.floor(Math.log10(range / 2)) : 1);
