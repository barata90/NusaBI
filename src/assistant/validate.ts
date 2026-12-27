/**
 * Pemeriksaan argumen alat terhadap skema JSON di toolSchemas.ts (subset yang dipakai: object tertutup,
 * array, string dengan enum, integer, boolean). Anthropic menjamin skema lewat *strict tool use*; penyedia
 * lain tidak, sehingga browser memeriksa semua argumen sebelum alat dijalankan dan mengembalikan galat
 * yang dapat diperbaiki model.
 */

type Schema = Record<string, unknown>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Pesan galat (bahasa Inggris, untuk model) atau null bila argumen sesuai skema. */
export function schemaProblem(schema: Schema, value: unknown, path = 'input'): string | null {
  switch (schema.type) {
    case 'object': {
      if (!isObj(value)) return `${path} must be an object`;
      const props = (schema.properties ?? {}) as Record<string, Schema>;
      for (const key of (schema.required ?? []) as string[]) if (!(key in value)) return `${path}.${key} is required`;
      for (const [key, v] of Object.entries(value)) {
        const sub = props[key];
        if (!sub) return `${path}.${key} is not a known property`;
        const problem = schemaProblem(sub, v, `${path}.${key}`);
        if (problem) return problem;
      }
      return null;
    }
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be an array`;
      for (const [i, v] of value.entries()) {
        const problem = schemaProblem(schema.items as Schema, v, `${path}[${i}]`);
        if (problem) return problem;
      }
      return null;
    }
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return `${path} must be one of ${(schema.enum as string[]).join(', ')}`;
      return null;
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) ? null : `${path} must be an integer`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be a boolean`;
    default:
      return null;
  }
}
