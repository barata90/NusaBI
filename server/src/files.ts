import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Berkas JSON ditulis ke berkas sementara lalu dinamai ulang, sehingga tidak pernah terbaca setengah jadi. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeText(path, JSON.stringify(value, null, 1));
}

let counter = 0;
export async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const part = `${path}.${process.pid}.${++counter}.part`;
  await writeFile(part, text, { mode: 0o600 });
  await rename(part, path);
}

export async function readJson<T>(path: string, otherwise: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return otherwise;
    throw e;
  }
}
