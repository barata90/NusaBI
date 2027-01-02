import { describe, expect, it } from 'vitest';
import { faults } from '../test/composeCheck';
import { MORE_PROMPTS } from '../test/prompts';
import { STARTERS } from './starters';
import type { Lang } from './words';

/**
 * Mesin perancang atas tujuh bidang lain (iklan, pabrik, mesin, pelayaran, keselamatan, asuransi, survei), dengan prompt contoh di Beranda dan prompt tambahan (src/test/prompts.ts), dalam dua bahasa.
 * Setiap dashboard harus sah sebagai berkas laporan, tertata tanpa tumpang tindih, dan setiap grafiknya berisi data.
 */
describe.each(STARTERS.filter((s) => s.id !== 'retail').flatMap((s) => (['en', 'id'] as Lang[]).map((lang) => ({ id: s.id, lang, prompts: [...s.prompts.map((p) => p[lang]), ...(MORE_PROMPTS[s.id]?.[lang] ?? [])] }))))(
  'dashboard dari prompt: $id ($lang)',
  ({ id, lang, prompts }) => {
    it.each(prompts)('%s', async (prompt) => {
      expect(await faults(id, lang, prompt)).toEqual([]);
    });
  },
);
