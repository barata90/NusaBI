/// <reference lib="webworker" />
import { bytesToBase64 } from './base64';

/**
 * Worker pengodean data tertanam (T29): gzip dan base64 untuk ratusan MB data dikerjakan di luar
 * thread utama sehingga antarmuka tetap merespons saat laporan besar disimpan.
 */
self.onmessage = async (e: MessageEvent<{ id: number; parts: Uint8Array[] }>) => {
  const { id, parts } = e.data;
  try {
    const cs = new CompressionStream('gzip');
    const out = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    for (const p of parts) await writer.write(p as Uint8Array<ArrayBuffer>);
    await writer.close();
    const payload = bytesToBase64(new Uint8Array(await out));
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, payload });
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
