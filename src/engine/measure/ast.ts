import type { Span } from './errors';

export type BinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '^'
  | '&'
  | '='
  | '=='
  | '<>'
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||';

export type Node =
  | { type: 'number'; value: number; span: Span }
  | { type: 'string'; value: string; span: Span }
  | { type: 'boolean'; value: boolean; span: Span }
  /** Tabel[Kolom] atau 'Nama Tabel'[Kolom] */
  | { type: 'column'; table: string; column: string; span: Span }
  /** [Nama] — referensi measure (atau kolom dalam konteks baris iterator). */
  | { type: 'bracketRef'; name: string; span: Span }
  /** Nama tabel tanpa kolom, misalnya argumen COUNTROWS(Penjualan). */
  | { type: 'table'; table: string; span: Span }
  | { type: 'call'; name: string; args: Node[]; span: Span; nameSpan: Span }
  | { type: 'binary'; op: BinaryOp; left: Node; right: Node; span: Span }
  | { type: 'unary'; op: '-' | '+' | 'NOT'; operand: Node; span: Span }
  | { type: 'in'; operand: Node; list: Node[]; span: Span }
  | { type: 'list'; items: Node[]; span: Span }
  /** VAR nama = ekspresi … RETURN ekspresi */
  | { type: 'var'; vars: VarDef[]; body: Node; span: Span };

export interface VarDef {
  name: string;
  nameSpan: Span;
  value: Node;
}

export type NodeOf<T extends Node['type']> = Extract<Node, { type: T }>;
