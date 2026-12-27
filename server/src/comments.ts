import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJson } from './files';

/** Komentar pembaca tentang sebuah grafik atau seluruh halaman, disimpan bersama laporannya. */
export interface Comment {
  id: string;
  page: string;
  /** Null: tentang seluruh halaman. */
  visual: string | null;
  /** Judul grafiknya dan pilihan yang sedang aktif saat ditulis, supaya jelas angka mana yang dibicarakan. */
  about: string;
  seen: string | null;
  /** Umur data yang dilihat penulisnya. */
  data: string | null;
  text: string;
  by: string;
  /** Peran penulisnya di laporan itu; `*` berarti semua baris. */
  role: string;
  /** Diperlihatkan kepada semua pembaca laporannya, juga yang melihat baris lain. */
  everybody: boolean;
  at: string;
}

export const MOST_COMMENTS = 1000;

/**
 * Sebuah komentar dapat menyebut angka. Karena itu ia hanya terlihat oleh orang yang melihat baris yang sama dan oleh yang
 * melihat semua baris, kecuali penulisnya memperlihatkannya kepada semua pembaca.
 */
export const maySee = (c: Comment, name: string, role: string): boolean => c.by === name || c.everybody || role === '*' || c.role === role;

export class Comments {
  /** Perubahan di satu laporan berjalan bergantian, sehingga dua komentar bersamaan tidak saling menimpa. */
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(private readonly store: string) {}

  private path = (report: string) => join(this.store, 'reports', report, 'comments.json');
  private all = (report: string) => readJson<Comment[]>(this.path(report), []);

  private change<T>(report: string, work: (all: Comment[]) => { next: Comment[]; out: T }): Promise<T> {
    const turn = (this.turns.get(report) ?? Promise.resolve()).then(async () => {
      const { next, out } = work(await this.all(report));
      await writeJson(this.path(report), next);
      return out;
    });
    const quiet = turn.catch(() => undefined).finally(() => this.turns.get(report) === quiet && this.turns.delete(report));
    this.turns.set(report, quiet);
    return turn;
  }

  async list(report: string, name: string, role: string): Promise<Comment[]> {
    return (await this.all(report)).filter((c) => maySee(c, name, role));
  }

  /** Berganti setiap kali ada komentar yang bertambah atau hilang dari pandangan orang ini. */
  async mark(report: string, name: string, role: string): Promise<string> {
    const seen = await this.list(report, name, role);
    return `${seen.length}/${seen.at(-1)?.id ?? ''}`;
  }

  /** Null bila laporannya sudah punya terlalu banyak komentar. */
  add(report: string, comment: Omit<Comment, 'id' | 'at'>): Promise<Comment | null> {
    const made: Comment = { id: randomUUID(), at: new Date().toISOString(), ...comment };
    return this.change(report, (all) => (all.length >= MOST_COMMENTS ? { next: all, out: null } : { next: [...all, made], out: made }));
  }

  /** `may` menentukan apakah orangnya boleh menghapus komentar itu. */
  remove(report: string, id: string, may: (c: Comment) => boolean): Promise<boolean> {
    return this.change(report, (all) => {
      const found = all.find((c) => c.id === id);
      return found && may(found) ? { next: all.filter((c) => c !== found), out: true } : { next: all, out: false };
    });
  }
}
