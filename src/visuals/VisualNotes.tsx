import type { ColorScaleId } from '../report/types';
import type { TFunction } from '../i18n';
import { scaleGradientCss } from './colorScale';

export { nameList } from './nameList';

/**
 * Komponen kecil bersama visual Sub-fase 2C-2: catatan data yang tidak digambar, legenda skala
 * warna, dan pola garis untuk sel/wilayah tanpa nilai (pembeda yang tidak bergantung warna).
 */

export function Notes({ items }: { items: Array<string | null | false | undefined> }) {
  const shown = items.filter((x): x is string => typeof x === 'string' && x !== '');
  if (!shown.length) return null;
  return (
    <div className="max-h-[35%] shrink-0 space-y-0.5 overflow-auto px-2 pb-1 text-xs text-[var(--text-muted)]" data-testid="visual-notes" role="note">
      {shown.map((text, i) => (
        <p key={i}>{text}</p>
      ))}
    </div>
  );
}

/** Pola garis diagonal (SVG) untuk legenda HTML. */
export function StripeSwatch({ fg, bg, size = 12 }: { fg: string; bg: string; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true" className="shrink-0 rounded-sm" style={{ outline: `1px solid ${fg}` }}>
      <rect width={size} height={size} fill={bg} />
      <path d={`M0 ${size} L${size} 0 M${-size / 2} ${size / 2} L${size / 2} ${-size / 2} M${size / 2} ${size * 1.5} L${size * 1.5} ${size / 2}`} stroke={fg} strokeWidth={1.5} />
    </svg>
  );
}

export function Swatch({ color, size = 12 }: { color: string; size?: number }) {
  return <span aria-hidden="true" className="inline-block shrink-0 rounded-sm" style={{ width: size, height: size, backgroundColor: color }} />;
}

/** Legenda skala warna (gradasi dengan teks minimum dan maksimum), opsional dengan contoh "kosong". */
export function ScaleLegend({
  scale,
  mode,
  own,
  minText,
  maxText,
  blank,
  t,
}: {
  scale: ColorScaleId;
  mode: 'light' | 'dark';
  /** Warna pertama palet laporan, untuk skala `palette`. */
  own?: string;
  minText: string;
  maxText: string;
  blank?: { label: string; fg: string; bg: string } | null;
  t: TFunction;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 text-xs text-[var(--text-secondary)]" aria-label={t('scale.legend', { min: minText, max: maxText })} role="img">
      <span className="flex items-center gap-1.5">
        <span className="tabular-nums">{minText}</span>
        <span aria-hidden="true" className="inline-block h-2.5 w-24 rounded-sm ring-1 ring-[var(--border)]" style={{ backgroundImage: scaleGradientCss(scale, mode, own) }} />
        <span className="tabular-nums">{maxText}</span>
      </span>
      {blank && (
        <span className="flex items-center gap-1.5">
          <StripeSwatch fg={blank.fg} bg={blank.bg} />
          {blank.label}
        </span>
      )}
    </div>
  );
}

const patternCache = new Map<string, HTMLCanvasElement>();

/**
 * Pola garis diagonal untuk ECharts (objek pola zrender `{ image, repeat }`). Dipakai untuk sel
 * heatmap dan wilayah peta tanpa nilai, sehingga "tanpa data" tidak hanya dibedakan lewat warna.
 * Di luar browser (test Node) mengembalikan warna latar biasa.
 */
export function stripeFill(fg: string, bg: string): string | { image: HTMLCanvasElement; repeat: 'repeat' } {
  if (typeof document === 'undefined') return bg;
  const key = `${fg}|${bg}`;
  let canvas = patternCache.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    const s = 8;
    canvas.width = s;
    canvas.height = s;
    const ctx = canvas.getContext('2d');
    if (!ctx) return bg;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(0, s);
    ctx.lineTo(s, 0);
    ctx.moveTo(-s / 2, s / 2);
    ctx.lineTo(s / 2, -s / 2);
    ctx.moveTo(s / 2, s * 1.5);
    ctx.lineTo(s * 1.5, s / 2);
    ctx.stroke();
    patternCache.set(key, canvas);
  }
  return { image: canvas, repeat: 'repeat' };
}
