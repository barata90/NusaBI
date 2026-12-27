/**
 * Penghubung database. Setiap jenis database hanya perlu menjawab tiga hal: tabel apa yang ada, kolom apa yang dimilikinya,
 * dan isinya baris demi baris. Sisanya (tipe, pemuatan, transformasi, aturan data) sama untuk semua.
 */

/** Tipe di NusaBI; setiap tipe database dipetakan ke salah satunya. */
export type SourceType = 'BIGINT' | 'DOUBLE' | 'VARCHAR' | 'BOOLEAN' | 'DATE' | 'TIMESTAMP' | 'TIME';

/** Tanggal dan waktu selalu berupa teks ISO, sehingga zona waktu komputer server tidak pernah menggeser nilainya. */
export type SourceValue = string | number | bigint | boolean | null;

export interface SourceColumn {
  name: string;
  type: SourceType;
  /** Tipe di database tidak pasti: dipersempit sesudah semua baris terbaca bila isinya memang selalu bilangan bulat atau selalu tanggal tanpa jam. */
  narrow?: 'BIGINT' | 'DATE';
}

export interface TableInfo {
  schema: string | null;
  name: string;
  kind: 'table' | 'view';
  /** Perkiraan dari catatan database; null bila tidak ada. */
  rows: number | null;
}

/** Yang dibaca: satu tabel, atau hasil satu SELECT. */
export interface ReadRequest {
  table?: { schema: string | null; name: string };
  sql?: string;
  /** Hanya baris sejak tanggal itu (ISO), dan baris yang tanggalnya kosong. Untuk tabel, bukan untuk SELECT. */
  since?: { column: string; from: string };
  /** Berhenti sesudah sekian baris (pratinjau, atau contoh kecil untuk menyusun laporan). */
  limit?: number;
}

export interface Source {
  columns: SourceColumn[];
  /** Sekumpulan baris sekaligus. Berhenti lebih awal (`return`) melepas sambungannya. */
  batches: AsyncIterable<SourceValue[][]>;
}

export interface Database {
  tables(): Promise<TableInfo[]>;
  read(request: ReadRequest): Promise<Source>;
  /** Mengerti `since`, sehingga pembaruan dapat membaca hanya baris terbaru dari tabel yang sangat besar. */
  partly?: boolean;
}

export class DatabaseError extends Error {
  constructor(
    readonly code: 'notSelect' | 'noTable' | 'unknownKind' | 'settings',
    message: string,
  ) {
    super(message);
  }
}

export const BATCH = 4000;

/**
 * Hanya satu SELECT yang boleh dikirim. Pagar sebenarnya tetap akun database yang hanya punya hak baca, ditambah transaksi
 * baca saja di setiap penghubung; pemeriksaan ini menolak kekeliruan lebih awal dengan pesan yang jelas.
 */
export function onlySelect(sql: string): string {
  const text = sql.replace(/;\s*$/, '').trim();
  const bare = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g, 'x').trim();
  if (!/^(select|with)\b/i.test(bare) || bare.includes(';')) throw new DatabaseError('notSelect', 'Only one SELECT can be sent to a database.');
  return text;
}

/** SELECT untuk permintaan itu, dengan cara mengutip nama dan menulis tanggal milik setiap database. */
export function selectOf(request: ReadRequest, quote: (name: string) => string, date: (iso: string) => string = (iso) => `DATE '${iso}'`): string {
  if (request.sql) return onlySelect(request.sql);
  if (!request.table) throw new DatabaseError('noTable', 'No table was chosen.');
  const { schema, name } = request.table;
  const all = `SELECT * FROM ${schema ? `${quote(schema)}.` : ''}${quote(name)}`;
  if (!request.since) return all;
  const { column, from } = request.since;
  if (!/^\d{4}-\d\d-\d\d$/.test(from)) throw new DatabaseError('settings', `${from} is not a date.`);
  return `${all} WHERE ${quote(column)} >= ${date(from)} OR ${quote(column)} IS NULL`;
}

/** Memotong aliran baris sesudah `limit` dan selalu menutup sumbernya. */
export async function* limited(rows: AsyncIterable<SourceValue[][]>, limit: number | undefined, close: () => Promise<void> | void): AsyncGenerator<SourceValue[][]> {
  let left = limit ?? Infinity;
  try {
    for await (const batch of rows) {
      if (batch.length >= left) {
        yield batch.slice(0, left);
        return;
      }
      left -= batch.length;
      yield batch;
    }
  } finally {
    await close();
  }
}
