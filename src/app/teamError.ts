import type { TFunction } from '../i18n';

/** Jawaban server yang bukan keberhasilan, dengan kode yang diterjemahkan layar. */
export class TeamError extends Error {
  constructor(
    readonly code: string,
    readonly detail: { message?: string; limit?: number; seconds?: number } = {},
  ) {
    super(detail.message ?? code);
    this.name = 'TeamError';
  }
}

const KNOWN = ['offline', 'notAllowed', 'notFound', 'noData', 'tooManyRows', 'tooSlow', 'badFile', 'manyComments'] as const;

export function teamErrorText(e: unknown, say: TFunction, locale = 'en-US'): string {
  if (!(e instanceof TeamError)) return e instanceof Error ? e.message : String(e);
  if (e.code === 'database') return say('team.db.failed', { message: e.message });
  const known = KNOWN.find((k) => k === e.code);
  return known ? say(`team.error.${known}`, { n: (e.detail.limit ?? 0).toLocaleString(locale) }) : say('team.error.other', { message: e.message });
}
