import { createElement, lazy, type ComponentProps, type ComponentType } from 'react';
import { code } from '../../engine/again';

/** Galat browser saat berkas kode tidak sampai: jaringannya putus, atau versi lamanya sudah diganti di server. */
export const isMissingPart = (e: Error): boolean => /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(e.message);

/** Bagian yang tidak sampai walau sudah diminta beberapa kali, dan cara memintanya dari awal. */
const missed = new Set<() => void>();

/** Dipanggil oleh tombol "Coba lagi": bagian yang tidak sampai diminta dari awal. */
export function askAgain(): void {
  for (const renew of missed) renew();
  missed.clear();
}

/**
 * `lazy()` untuk jaringan yang tidak selalu lancar. Berkas yang belum sampai diminta lagi beberapa kali, lalu galatnya diteruskan
 * ke batas galat di sekitarnya. `lazy()` menyimpan kegagalan itu untuk selamanya, jadi `askAgain()` membuat yang baru.
 * `load()` mengambil berkasnya sebelum dibutuhkan.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- sama dengan batas tipe milik lazy()
export function later<M, T extends ComponentType<any>>(get: () => Promise<M>, pick: (m: M) => T): ComponentType<ComponentProps<T>> & { load(): Promise<unknown> } {
  let wanted: Promise<{ default: T }> | null = null;
  const load = () =>
    (wanted ??= code(get)
      .then((m) => ({ default: pick(m) }))
      .catch((e: unknown) => {
        wanted = null;
        missed.add(() => (Part = lazy(load)));
        throw e;
      }));
  let Part = lazy(load);
  const Later = (props: ComponentProps<T>) => createElement(Part, props);
  return Object.assign(Later, { load });
}
