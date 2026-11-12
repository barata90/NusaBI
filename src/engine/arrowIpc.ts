/** Konversi format Arrow IPC tanpa membangun tabel Arrow di JavaScript (T29). */

const ARROW_MAGIC = [0x41, 0x52, 0x52, 0x4f, 0x57, 0x31]; // "ARROW1"
const ARROW_EOS = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]);

/**
 * Arrow IPC *file* menjadi bagian-bagian IPC *stream* tanpa menyalin: format file adalah "ARROW1",
 * padding, pesan-pesan format stream, footer, panjang footer, dan "ARROW1" lagi. Penanda akhir stream
 * (EOS) ditambahkan bila belum ada. Byte yang bukan format file dikembalikan apa adanya.
 */
export function arrowFileToStreamParts(bytes: Uint8Array): Uint8Array[] {
  const n = bytes.length;
  const isMagic = (at: number) => ARROW_MAGIC.every((b, i) => bytes[at + i] === b);
  if (n < 18 || !isMagic(0) || !isMagic(n - 6)) return [bytes];
  const footer = new DataView(bytes.buffer, bytes.byteOffset + n - 10, 4).getInt32(0, true);
  const end = n - 10 - footer;
  if (footer < 0 || end < 8) return [bytes];
  const body = bytes.subarray(8, end);
  const tail = body.subarray(Math.max(0, body.length - 8));
  const hasEos = tail.length === 8 && ARROW_EOS.every((b, i) => tail[i] === b);
  return hasEos ? [body] : [body, ARROW_EOS];
}
