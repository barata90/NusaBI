import { useCallback } from 'react';
import { create } from 'zustand';
import { en } from './en';
import { id } from './id';

/**
 * i18n ringan bertipe: kunci pesan diturunkan dari kamus Indonesia sehingga
 * kamus bahasa lain wajib lengkap (diperiksa oleh TypeScript).
 * Menambah bahasa baru: buat file kamus bertipe `Dictionary`, daftarkan di `DICTIONARIES`.
 */
export type MessageKey = keyof typeof id;
export type Dictionary = Record<MessageKey, string>;
export type Lang = 'id' | 'en';
export type Params = Record<string, string | number>;

const DICTIONARIES: Record<Lang, Dictionary> = { id, en };

export const LANGS: Array<{ code: Lang; label: string }> = [
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'en', label: 'English' },
];

const STORAGE_KEY = 'nusabi.lang';

function initialLang(): Lang {
  try {
    // ?lang=en di alamat, mis. dari tautan di situs berbahasa Inggris, mendahului pilihan yang tersimpan.
    const asked = new URLSearchParams(location.search).get('lang');
    if (asked === 'id' || asked === 'en') return asked;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'id' || saved === 'en') return saved;
  } catch {
    // localStorage tidak tersedia (mode privat/pratinjau)
  }
  return 'id';
}

/** Apakah bahasanya pernah dipilih sendiri; bila belum, server boleh menentukan bahasa pertamanya. */
export function hasChosenLang(): boolean {
  try {
    return new URLSearchParams(location.search).has('lang') || localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

interface LangState {
  lang: Lang;
  /** `keep = false`: bahasa bawaan server, tidak dicatat sebagai pilihan orangnya. */
  setLang(lang: Lang, keep?: boolean): void;
}

export const useLangStore = create<LangState>((set) => ({
  lang: typeof window === 'undefined' ? 'id' : initialLang(),
  setLang: (lang, keep = true) => {
    try {
      if (keep) localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // abaikan
    }
    document.documentElement.lang = lang;
    set({ lang });
  },
}));

/** `{n}` menjadi nilainya; `{n|row|rows}` memilih bentuk tunggal bila nilainya 1 (bahasa Inggris). */
export function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)(?:\|([^|{}]*)\|([^{}]*))?\}/g, (m, k: string, one?: string, many?: string) => (k in params ? (one === undefined ? String(params[k]) : String(params[k]) === '1' ? one : many!) : m));
}

export function translate(lang: Lang, key: MessageKey, params?: Params): string {
  return interpolate(DICTIONARIES[lang][key] ?? id[key], params);
}

/** Terjemahan di luar komponen React (memakai bahasa aktif saat ini). */
export function t(key: MessageKey, params?: Params): string {
  return translate(useLangStore.getState().lang, key, params);
}

export type TFunction = (key: MessageKey, params?: Params) => string;

export function useT(): TFunction {
  const lang = useLangStore((s) => s.lang);
  return useCallback((key: MessageKey, params?: Params) => translate(lang, key, params), [lang]);
}

export function localeOf(lang: Lang): string {
  return lang === 'id' ? 'id-ID' : 'en-US';
}

export function useLocale(): string {
  return localeOf(useLangStore((s) => s.lang));
}

export function isMessageKey(key: string): key is MessageKey {
  return key in id;
}
