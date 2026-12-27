import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { commentsOn, loadComments, useCommentStore, writeComment, type Comment } from './comments';

const comment = (id: string, page = 'p1'): Comment => ({ id, page, visual: null, about: 'Halaman', seen: null, data: null, text: id, name: 'Dewi', everybody: false, at: '2026-12-28T00:00:00Z', mayRemove: true });

beforeEach(() => useCommentStore.setState({ list: [], open: false, visual: null }));
afterEach(() => void vi.unstubAllGlobals());

it('daftar yang diminta sebelum sebuah komentar ditulis tidak menghilangkan komentar itu', async () => {
  let answerOld!: () => void;
  const old = new Promise<void>((r) => (answerOld = r));
  let asked = 0;
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    if (init.method === 'POST') return Response.json(comment('baru'), { status: 201 });
    if (asked++ > 0) return Response.json([comment('lama'), comment('baru')]);
    await old;
    return Response.json([comment('lama')]);
  });
  const loading = loadComments('penjualan');
  await writeComment('penjualan', { page: 'p1', visual: null, about: 'Halaman', seen: null, text: 'baru', everybody: false });
  answerOld();
  await loading;
  expect(useCommentStore.getState().list.map((c) => c.id)).toEqual(['lama', 'baru']);
  expect(asked).toBe(2);
});

it('komentar di halaman yang sudah dihapus tetap terbaca di halaman pertama', () => {
  const list = [comment('a'), comment('b', 'p2'), comment('c', 'sudah-dihapus')];
  const pages = [{ id: 'p1' }, { id: 'p2' }];
  expect(commentsOn(list, 'p1', pages).map((c) => c.id)).toEqual(['a', 'c']);
  expect(commentsOn(list, 'p2', pages).map((c) => c.id)).toEqual(['b']);
});
