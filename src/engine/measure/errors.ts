/**
 * Galat bahasa measure. Pesan untuk pengguna dirender lewat i18n berdasarkan `code`
 * dan `params`, sehingga test cukup memeriksa `code` tanpa bergantung pada bahasa UI.
 */
export interface Span {
  start: number;
  end: number;
}

export type MeasureErrorCode =
  // Lexer
  | 'unterminatedString'
  | 'unterminatedBracket'
  | 'unterminatedQuotedName'
  | 'unterminatedComment'
  | 'unexpectedChar'
  // Parser
  | 'emptyExpression'
  | 'unexpectedToken'
  | 'unexpectedEnd'
  | 'expectedToken'
  // Analisis semantik
  | 'unknownTable'
  | 'unknownColumn'
  | 'unknownMeasure'
  | 'unknownFunction'
  | 'wrongArgCount'
  | 'expectedColumn'
  | 'expectedTable'
  | 'expectedNumeric'
  | 'percentileShare'
  | 'expectedBoolean'
  | 'circularReference'
  | 'aggregateInRowContext'
  | 'measureInRowContext'
  | 'columnOutsideRowContext'
  | 'columnNotInRowContext'
  | 'filterMultipleTables'
  | 'filterNeedsColumn'
  | 'relatedNotReachable'
  | 'invalidFilterArgument'
  | 'tableAsValue'
  | 'listOutsideIn'
  | 'switchArgs'
  | 'incompatibleTypes'
  | 'invalidDateText'
  | 'referencedMeasureInvalid'
  // Sub-fase 2B: time intelligence dan fungsi konteks filter
  | 'tiNeedsDateColumn'
  | 'tiConstantRequired'
  | 'tiInvalidInterval'
  | 'tiInvalidYearEnd'
  | 'tiAnchorUnsupported'
  | 'tableFunctionAsValue'
  | 'iteratorTableUnsupported'
  | 'tableFilterOnDimension'
  // Sub-fase 2D-2: variabel, relasi, dan fungsi tabel
  | 'varNameExpected'
  | 'varNameConflict'
  | 'varInRowContext'
  | 'varTableContext'
  | 'varNotTable'
  | 'useRelationshipNotFound'
  | 'useRelationshipAmbiguous'
  | 'tableExpressionAsValue'
  | 'calculateTableFilterUnsupported'
  | 'nestedContextTransition';

export class MeasureError extends Error {
  readonly code: MeasureErrorCode;
  readonly params: Record<string, string | number>;
  readonly span: Span;

  constructor(code: MeasureErrorCode, span: Span, params: Record<string, string | number> = {}) {
    super(`${code} @${span.start}-${span.end} ${JSON.stringify(params)}`);
    this.name = 'MeasureError';
    this.code = code;
    this.params = params;
    this.span = span;
  }
}

export function isMeasureError(e: unknown): e is MeasureError {
  return e instanceof MeasureError;
}
