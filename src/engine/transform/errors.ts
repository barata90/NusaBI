/**
 * Galat langkah transformasi. Seperti galat measure, pesan dirender lewat i18n dari
 * `code` + `params`, sehingga test cukup memeriksa kode.
 */
export type TransformErrorCode =
  | 'columnNotFound'
  | 'noColumns'
  | 'duplicateColumnName'
  | 'invalidName'
  | 'reservedName'
  | 'tableNotFound'
  | 'circularReference'
  | 'keyCountMismatch'
  | 'keyTypeMismatch'
  | 'emptyDelimiter'
  | 'invalidPositions'
  | 'tooManyColumns'
  | 'tooManyRows'
  | 'invalidValue'
  | 'invalidExpression'
  | 'notTextColumn'
  | 'notNumericColumn'
  | 'missingParam'
  | 'notDateColumn'
  | 'calendarTooLarge'
  | 'sqlError';

export class TransformError extends Error {
  constructor(
    readonly code: TransformErrorCode,
    readonly params: Record<string, string | number> = {},
    /** Galat measure asli untuk `invalidExpression` (kode + parameter + posisi). */
    readonly detail?: { code: string; params: Record<string, string | number>; start: number; end: number },
  ) {
    super(`${code} ${JSON.stringify(params)}`);
    this.name = 'TransformError';
  }
}

export function isTransformError(e: unknown): e is TransformError {
  return e instanceof TransformError;
}
