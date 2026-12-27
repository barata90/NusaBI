import { useEffect, useRef, useState, type RefObject } from 'react';

/** Ukuran kotak gambar yang mengikuti ukuran visual. */
export function useArea(): [RefObject<HTMLDivElement | null>, { w: number; h: number }] {
  const box = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  return [box, area];
}

/** Tepi sewarna latar di sekeliling tulisan, agar garis yang lewat di belakangnya tidak mengganggu. */
export const HALO = { stroke: 'var(--surface)', strokeWidth: 5, strokeLinejoin: 'round', paintOrder: 'stroke' } as const;

export interface TipState {
  x: number;
  y: number;
  title: string;
  rows: Array<[string, string]>;
}

/** Keterangan saat kursor di atas gambar; posisinya dijaga agar tidak keluar dari kotak. */
export function SvgTip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null;
  return (
    <div className="pointer-events-none absolute z-30 w-60 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[13px] shadow-lg" style={{ left: Math.max(0, Math.min(tip.x + 14, width - 244)), top: tip.y + 16 }}>
      <p className="font-semibold text-[var(--text-primary)]">{tip.title}</p>
      {tip.rows.map(([k, v]) => (
        <p key={k} className="mt-0.5 flex justify-between gap-3 text-[var(--text-secondary)]">
          <span>{k}</span>
          <span className="font-semibold tabular-nums text-[var(--text-primary)]">{v}</span>
        </p>
      ))}
    </div>
  );
}
