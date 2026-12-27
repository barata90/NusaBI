import { describe, expect, it } from 'vitest';
import { createTestDb } from '../../src/test/duckdbNode';
import { arrowStream } from '../src/arrowOut';
import type { Source, SourceValue } from '../src/databases/types';

const source = (batches: SourceValue[][][]): Source => ({
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'pay', type: 'DOUBLE' },
    { name: 'name', type: 'VARCHAR' },
    { name: 'on', type: 'BOOLEAN' },
    { name: 'day', type: 'DATE' },
    { name: 'at', type: 'TIMESTAMP' },
    { name: 'clock', type: 'TIME' },
    { name: 'name', type: 'VARCHAR' },
  ],
  batches: (async function* () {
    yield* batches;
  })(),
});

describe('dari database ke browser', () => {
  it('memuat setiap jenis nilai di mesin browser tanpa mengubahnya', async () => {
    const browser = await createTestDb();
    const rows: SourceValue[][] = [
      ['9007199254740993', '12.5', 'é "x"\n日本', true, '1969-12-31', '1969-12-31 23:59:59.123456', '08:30:00', 'a'],
      [null, null, null, null, null, null, null, null],
      [-5, 0.1, '', false, '2024-02-29', '2024-02-29 00:00:00', '23:59:59.9', 'b'],
    ];
    const bytes = new Uint8Array(await new Response(arrowStream(source([rows, Array.from({ length: 3000 }, (_, i) => [i, i / 2, `n${i}`, true, '2020-01-01', '2020-01-01 10:00:00', '10:00:00', null])]))).arrayBuffer());
    (browser.conn as unknown as { insertArrowFromIPCStream(b: Uint8Array, o: object): void }).insertArrowFromIPCStream(bytes, { name: 't', create: true });
    expect((await browser.query('SELECT column_name, column_type FROM (DESCRIBE t)')).rows).toEqual([
      ['id', 'BIGINT'],
      ['pay', 'DOUBLE'],
      ['name', 'VARCHAR'],
      ['on', 'BOOLEAN'],
      ['day', 'DATE'],
      ['at', 'TIMESTAMP'],
      ['clock', 'TIME'],
      ['name 2', 'VARCHAR'],
    ]);
    expect((await browser.query('SELECT * REPLACE (epoch_us("at") AS "at") FROM t LIMIT 3')).rows).toEqual([
      ['9007199254740993', 12.5, 'é "x"\n日本', true, '1969-12-31', -876_544, '08:30:00', 'a'],
      [null, null, null, null, null, null, null, null],
      [-5, 0.1, '', false, '2024-02-29', 1_709_164_800_000_000, '23:59:59', 'b'],
    ]);
    expect((await browser.query('SELECT count(*), sum(id) FILTER (WHERE id < 5000) FROM t')).rows).toEqual([[3003, 4_498_495]]);
  });
  it('memuat hasil yang kosong dengan kolomnya', async () => {
    const browser = await createTestDb();
    const bytes = new Uint8Array(await new Response(arrowStream(source([]))).arrayBuffer());
    (browser.conn as unknown as { insertArrowFromIPCStream(b: Uint8Array, o: object): void }).insertArrowFromIPCStream(bytes, { name: 't', create: true });
    expect((await browser.query('SELECT count(*) FROM t')).rows).toEqual([[0]]);
  });
});
