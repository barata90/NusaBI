import { describe, expect, it } from 'vitest';
import { tableFromArrays, tableFromIPC, tableToIPC } from 'apache-arrow';
import { arrowFileToStreamParts } from './arrowIpc';

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/**
 * Berkas Arrow IPC seperti yang ditulis Arrow C++ (DuckDB): "ARROW1" + padding, pesan format stream
 * (skema, batch, opsional EOS), footer, panjang footer, "ARROW1". Footer diisi byte tiruan karena
 * konversi tidak membacanya.
 */
function cppStyleFile(stream: Uint8Array, withEos: boolean): Uint8Array {
  const body = withEos ? stream : stream.subarray(0, stream.length - 8);
  const footer = new Uint8Array(24).fill(7);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setInt32(0, footer.length, true);
  const magic = new TextEncoder().encode('ARROW1');
  return concat([magic, new Uint8Array(2), body, footer, len, magic]);
}

describe('Arrow IPC file ke stream tanpa salinan (T29)', () => {
  const table = tableFromArrays({ id: Int32Array.from({ length: 5000 }, (_, i) => i), nilai: Float64Array.from({ length: 5000 }, (_, i) => i / 4) });
  const stream = tableToIPC(table, 'stream');

  for (const withEos of [true, false]) {
    it(`stream hasil konversi dibaca sama dengan tabel aslinya (${withEos ? 'dengan' : 'tanpa'} EOS)`, () => {
      const file = cppStyleFile(stream, withEos);
      const parts = arrowFileToStreamParts(file);
      expect(parts).toHaveLength(withEos ? 1 : 2);
      // Bagian pertama menunjuk ke buffer yang sama (tanpa salinan).
      expect(parts[0]!.buffer).toBe(file.buffer);
      const back = tableFromIPC(concat(parts));
      expect(back.numRows).toBe(5000);
      expect(back.getChild('id')!.get(4999)).toBe(4999);
      expect(back.getChild('nilai')!.get(10)).toBe(2.5);
    });
  }

  it('byte yang bukan format file dikembalikan apa adanya', () => {
    expect(arrowFileToStreamParts(stream)).toEqual([stream]);
  });
});
