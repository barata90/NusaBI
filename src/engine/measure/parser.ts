import type { BinaryOp, Node, VarDef } from './ast';
import { MeasureError, type Span } from './errors';
import { tokenize, type Token, type TokenType } from './lexer';

const COMPARISON_OPS = new Set(['=', '==', '<>', '!=', '<', '<=', '>', '>=']);

/**
 * Parser recursive-descent dengan urutan presedensi mengikuti DAX:
 * `^` > tanda (+/-) > `* /` > `+ -` > `&` > perbandingan/IN > NOT > `&&` > `||`.
 */
export function parseMeasure(input: string): Node {
  const tokens = tokenize(input);
  if (tokens.length === 1) {
    throw new MeasureError('emptyExpression', { start: 0, end: input.length });
  }
  const parser = new Parser(tokens);
  const node = parser.parseExpression();
  parser.expectEnd();
  return node;
}

function join(a: Span, b: Span): Span {
  return { start: a.start, end: b.end };
}

function describe(token: Token): string {
  if (token.type === 'eof') return '';
  if (token.type === 'string') return `"${token.value}"`;
  if (token.type === 'quoted') return `'${token.value}'`;
  if (token.type === 'bracket') return `[${token.value}]`;
  return token.value;
}

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private next(): Token {
    const t = this.peek();
    if (t.type !== 'eof') this.pos++;
    return t;
  }

  private isOp(value: string): boolean {
    const t = this.peek();
    return t.type === 'op' && t.value === value;
  }

  private isKeyword(word: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.type === 'ident' && t.value.toUpperCase() === word;
  }

  private fail(token: Token, expected?: string): never {
    if (token.type === 'eof') {
      throw new MeasureError('unexpectedEnd', token.span, expected ? { expected } : {});
    }
    throw new MeasureError(
      expected ? 'expectedToken' : 'unexpectedToken',
      token.span,
      expected ? { expected, found: describe(token) } : { found: describe(token) },
    );
  }

  private expect(type: TokenType, label: string): Token {
    const t = this.peek();
    if (t.type !== type) this.fail(t, label);
    return this.next();
  }

  expectEnd(): void {
    const t = this.peek();
    if (t.type !== 'eof') this.fail(t);
  }

  parseExpression(): Node {
    return this.parseOr();
  }

  private parseOr(): Node {
    let left = this.parseAnd();
    while (this.isOp('||')) {
      this.next();
      const right = this.parseAnd();
      left = { type: 'binary', op: '||', left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseAnd(): Node {
    let left = this.parseNot();
    while (this.isOp('&&')) {
      this.next();
      const right = this.parseNot();
      left = { type: 'binary', op: '&&', left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseNot(): Node {
    // NOT sebagai operator (tanpa kurung langsung). NOT( ... ) ditangani sebagai fungsi.
    if (this.isKeyword('NOT') && this.peek(1).type !== 'lparen') {
      const tok = this.next();
      const operand = this.parseNot();
      return { type: 'unary', op: 'NOT', operand, span: join(tok.span, operand.span) };
    }
    return this.parseComparison();
  }

  private parseComparison(): Node {
    const left = this.parseConcat();
    const t = this.peek();
    if (t.type === 'op' && COMPARISON_OPS.has(t.value)) {
      this.next();
      const op = (t.value === '!=' ? '<>' : t.value) as BinaryOp;
      const right = this.parseConcat();
      return { type: 'binary', op, left, right, span: join(left.span, right.span) };
    }
    if (this.isKeyword('IN')) {
      this.next();
      const list = this.parsePrimary();
      if (list.type !== 'list') {
        throw new MeasureError('expectedToken', list.span, { expected: '{ … }', found: '' });
      }
      return { type: 'in', operand: left, list: list.items, span: join(left.span, list.span) };
    }
    return left;
  }

  private parseConcat(): Node {
    let left = this.parseAdditive();
    while (this.isOp('&')) {
      this.next();
      const right = this.parseAdditive();
      left = { type: 'binary', op: '&', left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.next().value as BinaryOp;
      const right = this.parseMultiplicative();
      left = { type: 'binary', op, left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary();
    while (this.isOp('*') || this.isOp('/')) {
      const op = this.next().value as BinaryOp;
      const right = this.parseUnary();
      left = { type: 'binary', op, left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseUnary(): Node {
    if (this.isOp('-') || this.isOp('+')) {
      const tok = this.next();
      const operand = this.parseUnary();
      return { type: 'unary', op: tok.value as '-' | '+', operand, span: join(tok.span, operand.span) };
    }
    return this.parsePower();
  }

  private parsePower(): Node {
    const base = this.parsePrimary();
    if (this.isOp('^')) {
      this.next();
      const exponent = this.parseUnary();
      return { type: 'binary', op: '^', left: base, right: exponent, span: join(base.span, exponent.span) };
    }
    return base;
  }

  private parsePrimary(): Node {
    const t = this.peek();
    switch (t.type) {
      case 'number': {
        this.next();
        return { type: 'number', value: Number(t.value), span: t.span };
      }
      case 'string': {
        this.next();
        return { type: 'string', value: t.value, span: t.span };
      }
      case 'lparen': {
        this.next();
        const inner = this.parseExpression();
        const close = this.expect('rparen', ')');
        // Simpan rentang termasuk kurung agar penanda galat tepat.
        return { ...inner, span: join(t.span, close.span) } as Node;
      }
      case 'lbrace': {
        this.next();
        const items: Node[] = [];
        if (this.peek().type !== 'rbrace') {
          items.push(this.parseExpression());
          while (this.peek().type === 'comma') {
            this.next();
            items.push(this.parseExpression());
          }
        }
        const close = this.expect('rbrace', '}');
        return { type: 'list', items, span: join(t.span, close.span) };
      }
      case 'bracket': {
        this.next();
        return { type: 'bracketRef', name: t.value, span: t.span };
      }
      case 'quoted': {
        this.next();
        const after = this.peek();
        if (after.type === 'bracket') {
          this.next();
          return { type: 'column', table: t.value, column: after.value, span: join(t.span, after.span) };
        }
        return { type: 'table', table: t.value, span: t.span };
      }
      case 'ident': {
        // VAR nama = ekspresi … RETURN ekspresi (blok variabel DAX, boleh di posisi ekspresi mana pun).
        if (t.value.toUpperCase() === 'VAR' && this.peek(1).type === 'ident') return this.parseVar();
        this.next();
        const after = this.peek();
        if (after.type === 'lparen') {
          this.next();
          const args: Node[] = [];
          if (this.peek().type !== 'rparen') {
            args.push(this.parseExpression());
            while (this.peek().type === 'comma') {
              this.next();
              args.push(this.parseExpression());
            }
          }
          const close = this.expect('rparen', ')');
          return {
            type: 'call',
            name: t.value.toUpperCase(),
            args,
            span: join(t.span, close.span),
            nameSpan: t.span,
          };
        }
        if (after.type === 'bracket') {
          this.next();
          return { type: 'column', table: t.value, column: after.value, span: join(t.span, after.span) };
        }
        const upper = t.value.toUpperCase();
        if (upper === 'TRUE' || upper === 'FALSE') {
          return { type: 'boolean', value: upper === 'TRUE', span: t.span };
        }
        return { type: 'table', table: t.value, span: t.span };
      }
      default:
        return this.fail(t);
    }
  }

  private parseVar(): Node {
    const start = this.peek().span;
    const vars: VarDef[] = [];
    while (this.isKeyword('VAR')) {
      this.next();
      const nameTok = this.peek();
      if (nameTok.type !== 'ident') throw new MeasureError('varNameExpected', nameTok.span, { found: describe(nameTok) });
      this.next();
      const eq = this.peek();
      if (!(eq.type === 'op' && (eq.value === '=' || eq.value === '=='))) this.fail(eq, '=');
      this.next();
      vars.push({ name: nameTok.value, nameSpan: nameTok.span, value: this.parseExpression() });
    }
    if (!this.isKeyword('RETURN')) this.fail(this.peek(), 'RETURN');
    this.next();
    const body = this.parseExpression();
    return { type: 'var', vars, body, span: join(start, body.span) };
  }
}
