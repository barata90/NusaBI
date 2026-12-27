import { beforeEach, describe, expect, it } from 'vitest';
import { useReportStore } from './store';

/** Grafik mana yang mengabaikan pilihan di grafik lain tetap benar saat visual dan halaman disalin atau dihapus. */
describe('visual yang diabaikan', () => {
  const s = () => useReportStore.getState();
  const visuals = (page = 0) => s().pages[page]!.visuals;
  let [a, b, c] = ['', '', ''];
  beforeEach(() => {
    s().reset('Halaman');
    a = s().addVisual('bar');
    b = s().addVisual('line');
    c = s().addVisual('slicer');
    s().updateOptions(b, { ignores: [a, c] });
  });
  it('salinan halaman mengabaikan visual di salinannya, bukan di halaman asalnya', () => {
    s().duplicatePage(s().pages[0]!.id, 'Salinan');
    const [x, y, z] = visuals(1);
    expect(y!.options.ignores).toEqual([x!.id, z!.id]);
    expect(new Set([a, b, c, x!.id, y!.id, z!.id]).size).toBe(6);
    expect(visuals(0)[1]!.options.ignores).toEqual([a, c]);
  });
  it('salinan sebuah visual juga diabaikan oleh yang mengabaikan aslinya', () => {
    s().duplicateVisual(a);
    expect(visuals()[1]!.options.ignores).toEqual([a, c, visuals()[3]!.id]);
  });
  it('visual yang dihapus hilang dari daftarnya', () => {
    s().removeVisual(a);
    expect(visuals().find((v) => v.id === b)!.options.ignores).toEqual([c]);
    s().removeVisual(c);
    expect(visuals().find((v) => v.id === b)!.options).not.toHaveProperty('ignores');
  });
});
