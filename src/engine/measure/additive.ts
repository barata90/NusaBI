import type { Measure } from '../../model/types';
import type { Node } from './ast';
import { parseMeasure } from './parser';

/** Hasilnya untuk dua bagian yang terpisah selalu dapat dijumlahkan menjadi hasil untuk keduanya. */
const SUMS = new Set(['SUM', 'SUMX', 'COUNT', 'COUNTA', 'COUNTX', 'COUNTAX', 'COUNTROWS', 'COUNTBLANK']);
/** Pengubah filter yang membuat setiap bagian memberi angka keseluruhan. */
const WIDER = new Set(['ALL', 'ALLEXCEPT', 'ALLSELECTED', 'REMOVEFILTERS']);

type Kind = 'sum' | 'constant' | 'other';

/**
 * Apakah nilai sebuah measure untuk setiap bagian, bila dijumlahkan, menjadi nilai keseluruhannya. Kalimat seperti "itu 22% dari
 * semuanya" hanya benar untuk measure seperti itu. Rata-rata, median, rasio, dan apa pun yang tidak pasti dijawab tidak.
 */
export function addsUp(expression: string, measures: Array<Pick<Measure, 'name' | 'expression'>>): boolean {
  const open = new Set<string>();
  const kindOf = (node: Node): Kind => {
    switch (node.type) {
      case 'number':
        return 'constant';
      case 'unary':
        return node.op === 'NOT' ? 'other' : kindOf(node.operand);
      case 'var':
        return kindOf(node.body);
      case 'bracketRef': {
        const name = node.name.toLowerCase();
        const found = measures.find((m) => m.name.toLowerCase() === name);
        if (!found || open.has(name)) return 'other';
        open.add(name);
        const kind = kindOf(parseMeasure(found.expression));
        open.delete(name);
        return kind;
      }
      case 'binary': {
        const [a, b] = [kindOf(node.left), kindOf(node.right)];
        if (a === 'constant' && b === 'constant') return 'constant';
        if (node.op === '+' || node.op === '-') return a === 'sum' && b === 'sum' ? 'sum' : 'other';
        if (node.op === '*') return (a === 'sum' && b === 'constant') || (a === 'constant' && b === 'sum') ? 'sum' : 'other';
        return node.op === '/' && a === 'sum' && b === 'constant' ? 'sum' : 'other';
      }
      case 'call': {
        const name = node.name.toUpperCase();
        if (SUMS.has(name)) return 'sum';
        const [first, ...rest] = node.args;
        if (!first) return 'other';
        if (name === 'CALCULATE') return rest.some((x) => x.type === 'call' && WIDER.has(x.name.toUpperCase())) ? 'other' : kindOf(first);
        // COALESCE([Orang], 0): bagian yang kosong dihitung nol.
        if (name === 'COALESCE') return kindOf(first) === 'sum' && rest.every((x) => x.type === 'number' && x.value === 0) ? 'sum' : 'other';
        return 'other';
      }
      default:
        return 'other';
    }
  };
  try {
    return kindOf(parseMeasure(expression)) === 'sum';
  } catch {
    return false;
  }
}
