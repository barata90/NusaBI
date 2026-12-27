import type { Measure } from '../model/types';

/**
 * Angka hidup di dalam teks: `{Nama measure}` pada judul, keterangan, dan blok teks diganti nilai measure itu menurut
 * filter, klik, peran, dan penggeser yang sedang berlaku. Dengan begitu sebuah kalimat tidak pernah menyebut angka yang
 * berbeda dari grafiknya. Nama yang tidak ada di model dibiarkan apa adanya.
 */
const SPOT = /\{([^{}]+)\}/g;
const key = (name: string) => name.trim().toLowerCase();

/** Measure yang disebut di dalam teks, masing-masing satu kali. */
export function liveMeasures(texts: Array<string | undefined>, measures: Measure[]): Measure[] {
  const out = new Map<string, Measure>();
  for (const text of texts) {
    for (const [, name] of (text ?? '').matchAll(SPOT)) {
      const m = measures.find((x) => key(x.name) === key(name!));
      if (m) out.set(m.id, m);
    }
  }
  return [...out.values()];
}

/** Mengisi teks; `values` memuat nama measure dan nilainya yang sudah ditulis menurut formatnya. */
export function fillLive(text: string, values: Array<{ name: string; text: string }>): string {
  return text.replace(SPOT, (whole, name: string) => values.find((v) => key(v.name) === key(name))?.text ?? whole);
}

/** Teks yang sama untuk daftar yang hanya menyebut nama grafiknya, tanpa menghitung: "Upah, [Bulan yang tampil]". */
export const withNames = (text: string): string => text.replace(SPOT, '[$1]');

/** Semua teks sebuah visual yang dapat memuat angka hidup. */
export const liveTextsOf = (v: { title?: string; options: { subtitle?: string; say?: string; text?: { heading?: string; body?: string } } }): Array<string | undefined> => [v.title, v.options.subtitle, v.options.say, v.options.text?.heading, v.options.text?.body];

/** Measure yang diganti nama tetap disebut dengan benar di dalam teks. */
export function renameLive<T extends { title?: string; options: { subtitle?: string; say?: string; text?: { heading?: string; body?: string } } }>(v: T, from: string, to: string): T {
  const f = (s: string | undefined) => s?.replace(SPOT, (whole, name: string) => (key(name) === key(from) ? `{${to}}` : whole));
  if (!liveTextsOf(v).some((s) => s && f(s) !== s)) return v;
  const { subtitle, say, text } = v.options;
  return { ...v, ...(v.title ? { title: f(v.title) } : {}), options: { ...v.options, ...(subtitle ? { subtitle: f(subtitle) } : {}), ...(say ? { say: f(say) } : {}), ...(text ? { text: { ...text, ...(text.heading ? { heading: f(text.heading) } : {}), ...(text.body ? { body: f(text.body) } : {}) } } : {}) } };
}
