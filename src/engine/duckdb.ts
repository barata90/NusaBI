import * as duckdb from '@duckdb/duckdb-wasm';
import ehWasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { tableToIPC, type Table } from 'apache-arrow';
import { arrowToResult, type QueryEngine, type QueryResult } from './result';
import { again } from './again';
import { arrowFileToStreamParts } from './arrowIpc';

/**
 * DuckDB-WASM di browser. Semua query berjalan di Web Worker; data tidak pernah dikirim
 * ke server. Ekstensi tidak diunduh dari internet (autoload/autoinstall dimatikan).
 */

export type EngineStatus =
  | { state: 'idle' }
  | { state: 'loading'; progress: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

type Listener = (s: EngineStatus) => void;

let status: EngineStatus = { state: 'idle' };
const listeners = new Set<Listener>();

function setStatus(s: EngineStatus): void {
  status = s;
  listeners.forEach((l) => l(s));
}

export function getEngineStatus(): EngineStatus {
  return status;
}

export function subscribeEngineStatus(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

interface Instance {
  db: duckdb.AsyncDuckDB;
  conn: duckdb.AsyncDuckDBConnection;
}

let instance: Promise<Instance> | null = null;

/**
 * Berkas mesin yang sudah ada di situs yang memuat NusaBI (mis. `VITE_DUCKDB_URL=/duckdb`), sehingga
 * tidak ikut disalin ke folder aplikasi. Alamatnya selalu di situs yang sama.
 */
const HOSTED = (import.meta.env.VITE_DUCKDB_URL as string | undefined)?.replace(/\/$/, '');
const WASM_BYTES = 36_000_000;

async function download(url: string, onProgress: (p: number) => void): Promise<string> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Gagal memuat engine: HTTP ${res.status}`);
  // Ukuran dari server adalah ukuran terkompresi, sedangkan yang dihitung di sini sudah dibuka.
  const total = res.headers.get('content-encoding') ? WASM_BYTES : Number(res.headers.get('content-length') ?? WASM_BYTES);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(Math.min(0.99, loaded / total));
  }
  return URL.createObjectURL(new Blob(chunks as BlobPart[], { type: 'application/wasm' }));
}

/**
 * Pada build produksi, wasm dipecah menjadi beberapa bagian (lihat vite.config.ts).
 * Bagian-bagian diunduh dari origin yang sama lalu disatukan menjadi Blob URL.
 */
async function resolveWasmUrl(onProgress: (p: number) => void): Promise<string> {
  if (HOSTED) return download(`${HOSTED}/duckdb-eh.wasm`, onProgress);
  const parts = __DUCKDB_WASM_PARTS__;
  if (!parts || parts < 1) return ehWasmUrl;
  const loaded = new Array<number>(parts).fill(0);
  const totals = new Array<number>(parts).fill(0);
  const buffers = await Promise.all(
    Array.from({ length: parts }, async (_, i) => {
      const res = await fetch(`${ehWasmUrl}.part${i}`);
      if (!res.ok || !res.body) throw new Error(`Gagal memuat engine (bagian ${i + 1}/${parts}): HTTP ${res.status}`);
      totals[i] = Number(res.headers.get('content-length') ?? 0);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded[i]! += value.byteLength;
        const total = totals.reduce((a, b) => a + b, 0);
        if (total > 0) onProgress(Math.min(0.99, loaded.reduce((a, b) => a + b, 0) / total));
      }
      return new Blob(chunks as BlobPart[]);
    }),
  );
  return URL.createObjectURL(new Blob(buffers, { type: 'application/wasm' }));
}

/**
 * Kode worker diambil lebih dulu, lalu dijalankan dari salinannya. Worker yang berkasnya tidak sampai tidak menggagalkan apa pun:
 * setiap permintaan kepadanya menunggu selamanya, sehingga laporannya tidak pernah selesai disiapkan.
 */
async function workerCode(): Promise<string> {
  const res = await fetch(HOSTED ? `${HOSTED}/duckdb-browser-eh.worker.js` : ehWorkerUrl);
  if (!res.ok) throw new Error(`Gagal memuat engine: HTTP ${res.status}`);
  return URL.createObjectURL(await res.blob());
}

async function boot(): Promise<Instance> {
  setStatus({ state: 'loading', progress: 0 });
  try {
    const [wasmUrl, code] = await Promise.all([again(() => resolveWasmUrl((p) => setStatus({ state: 'loading', progress: p }))), again(workerCode)]);
    const worker = new Worker(code);
    const logger = new duckdb.VoidLogger();
    const db = new duckdb.AsyncDuckDB(logger, worker);
    await db.instantiate(wasmUrl);
    await db.open({});
    const conn = await db.connect();
    await conn.query('SET autoinstall_known_extensions = false');
    await conn.query('SET autoload_known_extensions = false');
    const version = arrowToResult(await conn.query('SELECT version()')).rows[0]?.[0];
    setStatus({ state: 'ready', version: String(version ?? '') });
    return { db, conn };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    setStatus({ state: 'error', message });
    instance = null;
    throw e;
  }
}

export function getDuckDB(): Promise<Instance> {
  instance ??= boot();
  return instance;
}

/** Antrian sederhana agar perintah DDL dan query tidak saling mendahului. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

export const browserEngine: QueryEngine & {
  exec(sql: string): Promise<void>;
  execCancellable(sql: string, signal: AbortSignal): Promise<void>;
  arrow(sql: string): Promise<Table>;
  registerFile(name: string, file: File): Promise<void>;
  registerBuffer(name: string, data: Uint8Array): Promise<void>;
  registerText(name: string, text: string): Promise<void>;
  dropFile(name: string): Promise<void>;
  insertArrow(table: Table, name: string, create: boolean): Promise<void>;
  insertJSON(path: string, name: string): Promise<void>;
  exportIPC(sql: string): Promise<Uint8Array[]>;
  importIPC(buffer: Uint8Array, name: string): Promise<void>;
} = {
  async query(sql: string): Promise<QueryResult> {
    const { conn } = await getDuckDB();
    return serial(async () => arrowToResult(await conn.query(sql)));
  },
  async arrow(sql: string): Promise<Table> {
    const { conn } = await getDuckDB();
    return serial(() => conn.query(sql));
  },
  async exec(sql: string): Promise<void> {
    const { conn } = await getDuckDB();
    await serial(() => conn.query(sql));
  },
  /**
   * Menjalankan perintah lewat *pending query* DuckDB; saat `signal` dibatalkan, `cancelSent` meminta
   * mesin berhenti pada titik aman berikutnya (T32). Pada uji 3 juta baris CSV titik itu baru tercapai
   * sesudah berkas selesai dibaca; pemanggil membuang tabel yang terbentuk.
   */
  async execCancellable(sql: string, signal: AbortSignal): Promise<void> {
    const { conn } = await getDuckDB();
    await serial(async () => {
      if (signal.aborted) throw new DOMException('Dibatalkan', 'AbortError');
      const onAbort = () => void conn.cancelSent().catch(() => undefined);
      signal.addEventListener('abort', onAbort);
      try {
        const reader = await conn.send(sql, true);
        for await (const batch of reader) void batch;
      } catch (e) {
        if (signal.aborted) throw new DOMException('Dibatalkan', 'AbortError');
        throw e;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
      if (signal.aborted) throw new DOMException('Dibatalkan', 'AbortError');
    });
  },
  async registerFile(name, file) {
    const { db } = await getDuckDB();
    await db.registerFileHandle(name, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
  },
  async registerBuffer(name, data) {
    const { db } = await getDuckDB();
    await db.registerFileBuffer(name, data);
  },
  async registerText(name, text) {
    const { db } = await getDuckDB();
    await db.registerFileText(name, text);
  },
  async dropFile(name) {
    const { db } = await getDuckDB();
    await db.dropFile(name);
  },
  async insertArrow(table, name, create) {
    const { conn } = await getDuckDB();
    // Dikirim sebagai IPC agar tidak bergantung pada identitas kelas apache-arrow.
    await serial(() => conn.insertArrowFromIPCStream(tableToIPC(table, 'stream'), { name, create }));
  },
  async insertJSON(path, name) {
    const { conn } = await getDuckDB();
    await serial(() => conn.insertJSONFromPath(path, { name }));
  },
  async exportIPC(sql) {
    const { conn } = await getDuckDB();
    // T29: byte Arrow IPC (format file) diambil langsung dari worker dan diubah menjadi format stream
    // tanpa salinan, tanpa membangun tabel Arrow di thread utama lalu menyerialkannya ulang.
    const file = await serial(() => conn.useUnsafe((bindings, id) => bindings.runQuery(id, sql)));
    return arrowFileToStreamParts(file);
  },
  async importIPC(buffer, name) {
    const { conn } = await getDuckDB();
    await serial(() => conn.insertArrowFromIPCStream(buffer, { name, create: true }));
  },
};
