import { MeasureError, type Span } from './errors';

export type TokenType =
  | 'number'
  | 'string'
  | 'ident' // nama fungsi atau tabel tanpa kutip
  | 'quoted' // 'Nama Tabel'
  | 'bracket' // [Nama Kolom] atau [Nama Measure]
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'lbrace'
  | 'rbrace'
  | 'comma'
  | 'eof';

export interface Token {
  type: TokenType;
  /** Nilai mentah untuk op/ident, isi tanpa kutip untuk string/quoted/bracket. */
  value: string;
  span: Span;
}

const OPERATORS = ['&&', '||', '<>', '<=', '>=', '==', '!=', '+', '-', '*', '/', '^', '&', '=', '<', '>'];

function isIdentStart(ch: string): boolean {
  return /[\p{L}_]/u.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[\p{L}\p{N}_.]/u.test(ch);
}

/**
 * Memecah teks ekspresi menjadi token. Mendukung komentar `//`, `--`, dan `/* *\/`,
 * string "..." dengan escape "" , nama tabel '...' dengan escape '' , serta
 * referensi [ ... ] dengan escape ]] (konvensi DAX).
 */
export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i]!;

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Komentar
    if ((ch === '/' && input[i + 1] === '/') || (ch === '-' && input[i + 1] === '-')) {
      while (i < n && input[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      const start = i;
      const close = input.indexOf('*/', i + 2);
      if (close < 0) throw new MeasureError('unterminatedComment', { start, end: n });
      i = close + 2;
      continue;
    }

    const start = i;

    // Angka: 12, 12.5, .5, 1e6
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] ?? ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(input.slice(i));
      const text = m![0];
      i += text.length;
      tokens.push({ type: 'number', value: text, span: { start, end: i } });
      continue;
    }

    if (ch === '"') {
      const { value, end } = readDelimited(input, i, '"', 'unterminatedString');
      i = end;
      tokens.push({ type: 'string', value, span: { start, end } });
      continue;
    }

    if (ch === "'") {
      const { value, end } = readDelimited(input, i, "'", 'unterminatedQuotedName');
      i = end;
      tokens.push({ type: 'quoted', value, span: { start, end } });
      continue;
    }

    if (ch === '[') {
      let j = i + 1;
      let value = '';
      for (;;) {
        if (j >= n) throw new MeasureError('unterminatedBracket', { start, end: n });
        const c = input[j]!;
        if (c === ']') {
          if (input[j + 1] === ']') {
            value += ']';
            j += 2;
            continue;
          }
          j++;
          break;
        }
        value += c;
        j++;
      }
      i = j;
      tokens.push({ type: 'bracket', value: value.trim(), span: { start, end: i } });
      continue;
    }

    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(input[j]!)) j++;
      tokens.push({ type: 'ident', value: input.slice(i, j), span: { start, end: j } });
      i = j;
      continue;
    }

    const single: Record<string, TokenType> = {
      '(': 'lparen',
      ')': 'rparen',
      '{': 'lbrace',
      '}': 'rbrace',
      ',': 'comma',
      ';': 'comma', // pemisah argumen gaya lokal (Excel/DAX berlokal Indonesia)
    };
    const singleType = single[ch];
    if (singleType) {
      tokens.push({ type: singleType, value: ch, span: { start, end: i + 1 } });
      i++;
      continue;
    }

    const op = OPERATORS.find((o) => input.startsWith(o, i));
    if (op) {
      tokens.push({ type: 'op', value: op, span: { start, end: i + op.length } });
      i += op.length;
      continue;
    }

    throw new MeasureError('unexpectedChar', { start, end: i + 1 }, { char: ch });
  }

  tokens.push({ type: 'eof', value: '', span: { start: n, end: n } });
  return tokens;
}

function readDelimited(
  input: string,
  start: number,
  quote: string,
  code: 'unterminatedString' | 'unterminatedQuotedName',
): { value: string; end: number } {
  let j = start + 1;
  let value = '';
  for (;;) {
    if (j >= input.length) throw new MeasureError(code, { start, end: input.length });
    const c = input[j]!;
    if (c === quote) {
      if (input[j + 1] === quote) {
        value += quote;
        j += 2;
        continue;
      }
      return { value, end: j + 1 };
    }
    value += c;
    j++;
  }
}
