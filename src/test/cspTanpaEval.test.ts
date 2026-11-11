import { describe, expect, it } from 'vitest';
import { IZIN, izinUntuk, periksaBerkas, temukanEval } from '../../scripts/cspTanpaEval';
import { createIsValidFunction } from '../engine/import/arrowValid';

describe('pengganti createIsValidFunction apache-arrow (T01)', () => {
  it('tanpa daftar nilai kosong: semua nilai sah', () => {
    expect(createIsValidFunction()(null)).toBe(true);
    expect(createIsValidFunction([])(undefined)).toBe(true);
  });

  it('bawaan builder [null, undefined]', () => {
    const ok = createIsValidFunction([null, undefined]);
    expect([null, undefined, 0, '', false, Number.NaN, 0n, 'x'].map((v) => ok(v))).toEqual([false, false, true, true, true, true, true, true]);
  });

  it('nilai kosong kustom memakai kesamaan persis (=== seperti case pada switch), termasuk NaN dan bigint', () => {
    const ok = createIsValidFunction<unknown>([null, 'N/A', Number.NaN, -1, 5n]);
    expect(ok('N/A')).toBe(false);
    expect(ok('n/a')).toBe(true);
    expect(ok(Number.NaN)).toBe(false);
    expect(ok(-1)).toBe(false);
    expect(ok('-1')).toBe(true);
    expect(ok(5n)).toBe(false);
    expect(ok(5)).toBe(true);
    expect(ok(undefined)).toBe(true);
    // Tanpa NaN di daftar, NaN dianggap sah (sama dengan aslinya).
    expect(createIsValidFunction([null])(Number.NaN)).toBe(true);
  });

  it('tidak menyusun kode dari teks', () => {
    expect(createIsValidFunction.toString()).not.toMatch(/new Function|eval\(/);
  });
});

describe('pemeriksa eval pada hasil build', () => {
  it('menemukan eval, new Function, Function(), dan timer bertipe teks', () => {
    const kode = 'a=eval(x);b=new Function("x","return x");c=Function(`return this`)();setTimeout("go()",1);(0,eval)(s)';
    expect(temukanEval('assets/a.js', kode).map((k) => k.pola)).toEqual(['eval', 'Function', 'Function', 'timer-teks', 'eval']);
  });

  it('mengabaikan akses anggota dan nama yang hanya mirip', () => {
    const kode = 'new WebAssembly.Function(t,e);obj.eval(1);evaluate(x);isFunction(y);setTimeout(()=>1,5)';
    expect(temukanEval('assets/a.js', kode)).toEqual([]);
  });

  it('kemunculan di luar daftar izin ditolak; yang cocok konteks dan nama berkasnya diizinkan', () => {
    const geo = 'function On(e){return A(e)?typeof JSON<`u`&&JSON.parse?JSON.parse(e):Function(`return (`+e+`);`)():e}';
    expect(izinUntuk(temukanEval('assets/MapVisual-abc.js', geo)[0]!)?.id).toBe('echarts-geojson');
    // Kode yang sama di bundel utama tidak diizinkan (izin terikat nama berkas).
    expect(periksaBerkas([{ nama: 'assets/index-abc.js', kode: geo }])).toHaveLength(1);
    // Builder Arrow tanpa tambalan di bundel utama ditolak.
    const arrow = 'return false;\\n    }")),o.length!==t.length&&(e="if (x !== x) return false;\\n".concat(e)),new Function("x","".concat(e,"\\nreturn true;"))}';
    expect(periksaBerkas([{ nama: 'assets/index-abc.js', kode: arrow }])).toHaveLength(1);
    expect(periksaBerkas([{ nama: 'assets/duckdb-browser-eh.worker-abc.js', kode: arrow }])).toHaveLength(0);
  });

  it('setiap izin punya alasan', () => {
    for (const z of IZIN) expect(z.alasan.length, z.id).toBeGreaterThan(20);
  });
});
