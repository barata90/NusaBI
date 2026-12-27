import type { ReactNode } from 'react';
import { AutoBadge } from './AutoBadge';

/** Kesimpulan satu kalimat di atas gambar. Selalu ditulis dari hasil hitungan, tidak pernah tersimpan. */
export const Verdict = ({ children }: { children: ReactNode }) => (
  <p className="analysis-verdict" aria-live="polite" data-testid="verdict">
    {children} <AutoBadge changed={String(children)} />
  </p>
);

/** Cara membaca atau cara menghitung, di bawah gambar. */
export const Note = ({ children }: { children: ReactNode }) => <p className="analysis-note">{children}</p>;

/** Pengganti gambar bila datanya belum cukup. */
export const NotEnough = ({ children }: { children: ReactNode }) => <p className="flex h-full items-center justify-center p-4 text-center text-sm text-[var(--text-muted)]">{children}</p>;

/** Warna untuk yang tidak menonjol: cukup gelap agar terbaca, cukup pudar agar tidak menarik mata. */
export const QUIET = 'color-mix(in oklab, var(--text-muted) 55%, var(--surface))';
export const TRACK = 'color-mix(in oklab, var(--border-strong) 45%, var(--surface))';
