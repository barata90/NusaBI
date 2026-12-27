import { tokenize } from '../engine/measure/lexer';
import type { ModelSnapshot } from '../model/types';

export interface References {
  columns: Array<{ tableId: string; column: string }>;
  tables: string[];
  measures: string[];
}

/** Tabel, kolom, dan measure yang disebut sebuah ekspresi. Ekspresi yang salah tulis tidak menghasilkan apa pun. */
export function parseReferences(expression: string, model: ModelSnapshot): References {
  const out: References = { columns: [], tables: [], measures: [] };
  let tokens: ReturnType<typeof tokenize>;
  try {
    tokens = tokenize(expression);
  } catch {
    return out;
  }
  const table = (name: string) => model.tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
  for (const [i, tok] of tokens.entries()) {
    if (tok.type === 'bracket') {
      const before = tokens[i - 1];
      const owner = before && (before.type === 'ident' || before.type === 'quoted') && before.span.end === tok.span.start ? table(before.value) : undefined;
      if (owner) out.columns.push({ tableId: owner.id, column: owner.columns.find((c) => c.name.toLowerCase() === tok.value.toLowerCase())?.name ?? tok.value });
      else {
        const m = model.measures.find((x) => x.name.toLowerCase() === tok.value.toLowerCase());
        if (m) out.measures.push(m.id);
      }
    } else if (tok.type === 'ident' || tok.type === 'quoted') {
      const next = tokens[i + 1];
      const t = table(tok.value);
      if (t && next?.type !== 'bracket' && !(tok.type === 'ident' && next?.type === 'lparen')) out.tables.push(t.id);
    }
  }
  return out;
}
