import { expect, it, vi } from 'vitest';
import { remoteEngine } from './remote';

it('meminta semua grafik dihitung ulang sekali untuk setiap data baru, dan mengabaikan jawaban lama yang terlambat', async () => {
  let run: string | null = '20261228060000000';
  const onNewData = vi.fn();
  const engine = remoteEngine(async (sql) => ({ result: { columns: [sql], rows: [] }, data: run }), onNewData);
  await engine.query('a');
  engine.saw(run);
  engine.saw(null);
  expect(onNewData).not.toHaveBeenCalled();
  const old = run;
  run = '20261228070000000';
  expect((await engine.query('b')).columns).toEqual(['b']);
  engine.saw(run);
  await Promise.resolve();
  expect(onNewData).toHaveBeenCalledTimes(1);
  engine.saw(old);
  engine.saw(run);
  await Promise.resolve();
  expect(onNewData).toHaveBeenCalledTimes(1);
  engine.saw('20261228080000000');
  await Promise.resolve();
  expect(onNewData).toHaveBeenCalledTimes(2);
});
