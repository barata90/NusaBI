import { quoteTableName } from '../engine/measure/compiler';
import { tokenize } from '../engine/measure/lexer';

/**
 * Mengganti nama tabel atau measure di dalam teks ekspresi berbasis token, sehingga
 * string literal dan komentar tidak ikut terganti. Bila ekspresi tidak dapat
 * di-tokenize (sedang salah ketik), teks dikembalikan apa adanya.
 */
export function renameInExpression(
  expression: string,
  kind: 'table' | 'measure',
  oldName: string,
  newName: string,
): string {
  let tokens;
  try {
    tokens = tokenize(expression);
  } catch {
    return expression;
  }
  const lower = oldName.toLowerCase();
  let out = '';
  let cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    let replacement: string | null = null;
    if (kind === 'table' && (tok.type === 'ident' || tok.type === 'quoted') && tok.value.toLowerCase() === lower) {
      // Identifier diikuti "(" adalah nama fungsi, bukan tabel.
      const next = tokens[i + 1];
      if (!(tok.type === 'ident' && next?.type === 'lparen')) replacement = quoteTableName(newName);
    }
    if (kind === 'measure' && tok.type === 'bracket' && tok.value.toLowerCase() === lower) {
      // [Nama] tepat setelah tabel adalah kolom, bukan measure.
      const prev = tokens[i - 1];
      const isColumn = prev && (prev.type === 'ident' || prev.type === 'quoted') && prev.span.end === tok.span.start;
      if (!isColumn) replacement = `[${newName.replace(/]/g, ']]')}]`;
    }
    if (replacement !== null) {
      out += expression.slice(cursor, tok.span.start) + replacement;
      cursor = tok.span.end;
    }
  }
  return out + expression.slice(cursor);
}

/**
 * Mengganti `Tabel[kolom lama]` menjadi `Tabel[kolom baru]` di teks ekspresi (berbasis token; nama tabel
 * dan kolom tidak peka huruf besar/kecil). Kolom tanpa tabel di depannya tidak diubah.
 */
export function renameColumnInExpression(expression: string, tableName: string, oldColumn: string, newColumn: string): string {
  let tokens;
  try {
    tokens = tokenize(expression);
  } catch {
    return expression;
  }
  const table = tableName.toLowerCase();
  const column = oldColumn.toLowerCase();
  let out = '';
  let cursor = 0;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = tokens[i - 1]!;
    if (tok.type !== 'bracket' || tok.value.toLowerCase() !== column) continue;
    if (!((prev.type === 'ident' || prev.type === 'quoted') && prev.value.toLowerCase() === table && prev.span.end === tok.span.start)) continue;
    out += expression.slice(cursor, tok.span.start) + `[${newColumn.replace(/]/g, ']]')}]`;
    cursor = tok.span.end;
  }
  return out + expression.slice(cursor);
}
