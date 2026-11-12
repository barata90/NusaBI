import { encodeTableData, type EmbeddedTable } from './serialize';

/**
 * Pengodean data tertanam di Web Worker (T29). Gzip ratusan MB di thread utama menjadi satu tugas
 * panjang (±6,5 detik untuk 3 juta baris di Chromium) yang membekukan antarmuka; di worker, thread
 * utama tetap bebas. Di lingkungan tanpa Worker (test Node) dipakai `encodeTableData`.
 */
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve(payload: string): void; reject(e: Error): void }>();

function encoder(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./encodeWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; payload?: string; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error !== undefined) p.reject(new Error(e.data.error));
      else p.resolve(e.data.payload ?? '');
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'encode worker'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

export async function encodeEmbedded(parts: Uint8Array[], rows: number): Promise<EmbeddedTable> {
  const w = encoder();
  if (!w) return encodeTableData(parts, rows);
  const id = ++seq;
  // Buffer besar dipindahkan (tanpa salinan); potongan kecil (mis. penanda akhir stream) disalin.
  const transfer = [...new Set(parts.filter((p) => p.byteLength > 1 << 20).map((p) => p.buffer as ArrayBuffer))];
  const payload = await new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, parts }, transfer);
  });
  return { encoding: 'arrow-ipc-stream+gzip+base64', rows, payload };
}
