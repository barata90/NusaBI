import { expect, it } from 'vitest';
import type { VisualType } from '../../report/types';
import type { ChartEnv } from '../../visuals/chartEnv';
import type { VisualQueries } from '../../visuals/query';
import { asTouch, clickHint, filtersOthers } from './clickHint';
import { examplePoint } from './example';

const queries = { mainKeys: [{ name: 'Unit' }], mainMeasures: [{ name: 'Orang' }] } as unknown as VisualQueries;
const results = { main: { columns: [], rows: [['A', 3], [null, 90], ['B', 12]] } } as never;
const example = (type: VisualType) => examplePoint({ id: 'v', type, layout: { x: 0, y: 0, w: 1, h: 1 }, fields: {}, options: {} }, queries, results, {} as ChartEnv);

it('contohnya titik terbesar yang bernama, dan hanya untuk visual yang menyaring visual lain', () => {
  expect(example('bar')).toEqual([{ field: queries.mainKeys[0], value: 'B' }]);
  // Kohor menjawab klik di dalam gambarnya sendiri.
  expect(clickHint({ type: 'cohort' })).not.toBeNull();
  expect(example('cohort')).toBeNull();
});

it('visual yang pilihannya dapat menyaring visual lain', () => {
  expect((['bar', 'table', 'slicer', 'flow'] as VisualType[]).every(filtersOthers)).toBe(true);
  expect((['cohort', 'parameter', 'text', 'card', 'reading'] as VisualType[]).some(filtersOthers)).toBe(false);
});

it('di layar sentuh ajakannya menyebut mengetuk', () => {
  expect(asTouch('Written just now, from what you clicked. Click something else and it changes.', true)).toBe('Written just now, from what you tapped. Tap something else and it changes.');
  expect(asTouch('Klik batang mana pun. Penjelasan itu berubah setiap kali Anda mengeklik.', true)).toBe('Ketuk batang mana pun. Penjelasan itu berubah setiap kali Anda mengetuk.');
  expect(asTouch('Click a bar', false)).toBe('Click a bar');
});
