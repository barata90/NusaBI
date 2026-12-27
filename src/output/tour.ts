import type { TFunction } from '../i18n';
import type { Page } from '../report/types';
import type { PageContent } from './content';

/**
 * Panduan halaman: satu langkah untuk setiap visual, dari kiri atas ke kanan bawah. Kalimatnya milik penyusun laporan
 * bila ia menulisnya, selain itu kesimpulan otomatis, dan sebagai pilihan terakhir keterangan di bawah judul.
 */
export interface TourStep {
  /** Visual yang ditunjuk. Kartu angka yang berderet menjadi satu langkah. */
  ids: string[];
  title: string;
  text: string;
  /** Kalimatnya ditulis otomatis dari angkanya. */
  auto: boolean;
}

export function tourSteps(page: Page, content: PageContent, t: TFunction): TourStep[] {
  const at = new Map(page.visuals.map((v) => [v.id, v.layout.y * 1000 + v.layout.x]));
  const steps: Array<TourStep & { at: number }> = [];
  if (content.figures.length) {
    steps.push({ ids: content.figures.map((f) => f.id), title: t('tour.figures'), text: `${content.figures.map((f) => `${f.label}: ${f.text}`).join('. ')}.`, auto: true, at: Math.min(...content.figures.map((f) => at.get(f.id) ?? 0)) });
  }
  for (const v of content.visuals) {
    const text = v.say || v.conclusion || v.subtitle;
    if (text) steps.push({ ids: [v.id], title: v.title, text, auto: !v.say && !!v.conclusion, at: at.get(v.id) ?? 0 });
  }
  return steps.sort((a, b) => a.at - b.at).map(({ at: _, ...s }) => s);
}

/** Ringkasan halaman sebagai teks biasa, untuk surel atau pesan. */
export function summaryText(page: PageContent, steps: TourStep[]): string {
  return [page.name, '', ...(page.heading ? [page.heading, ''] : []), ...steps.map((s) => `${s.title}: ${s.text}`)].join('\n');
}
