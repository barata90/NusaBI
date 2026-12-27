import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { extname, join, normalize, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { createGzip } from 'node:zlib';
import { isLocal, type Settings } from './settings';

/** Sisi jaringan: berkas aplikasi, batas ukuran, pemampatan, dan kepala keamanan yang sama dengan versi di web. */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.csv': 'text/csv; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};
const SMALL = 2 * 1024 * 1024;
const REPORT = 600 * 1024 * 1024;

type Rule = { pattern: string; headers: Array<[string, string]> };

/** Aturan dari `public/_headers`, berkas yang sama yang dipakai saat aplikasi diterbitkan di web. */
export function parseHeaders(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: [] });
    else {
      const i = line.indexOf(':');
      rules.at(-1)?.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}

const matches = (pattern: string, path: string) => (pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path);
const squeezes = (request: IncomingMessage) => /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''));

export function createListener(settings: Settings, folder: string, app: (request: Request, from: string) => Promise<Response>): RequestListener {
  const rules = parseHeaders(readFileSync(join(folder, '_headers'), 'utf8'));
  const own = settings.address ? new URL(settings.address).host : null;

  const headersFor = (response: ServerResponse, path: string) => {
    for (const rule of rules) if (matches(rule.pattern, path)) for (const [k, v] of rule.headers) response.setHeader(k, v);
    if (settings.https || own) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
  };

  const sendFile = (request: IncomingMessage, response: ServerResponse, path: string) => {
    const look = settings.look && path.startsWith('/look/');
    const root = look ? settings.look! : folder;
    const wanted = normalize(join(root, look ? path.slice(5) : path));
    const found = wanted.startsWith(root + sep) && !path.startsWith('/_') && statSync(wanted, { throwIfNoEntry: false })?.isFile();
    // Alamat halaman dijawab dengan aplikasinya; berkas yang tidak ada dijawab apa adanya.
    if (!found && extname(path)) return void response.writeHead(404).end();
    const file = found ? wanted : join(folder, 'index.html');
    headersFor(response, found ? path : '/index.html');
    response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    response.setHeader('Vary', 'Accept-Encoding');
    const stream = createReadStream(file).once('error', () => response.destroy());
    if (squeezes(request)) {
      response.setHeader('Content-Encoding', 'gzip');
      stream.pipe(createGzip({ level: 6 })).pipe(response);
    } else stream.pipe(response);
  };

  const sendAnswer = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const publishing = url.pathname === '/api/reports' && request.method === 'POST';
    const most = publishing ? REPORT : SMALL;
    // Sisa kirimannya tidak dibaca lagi, jadi sambungannya juga ditutup.
    if (Number(request.headers['content-length'] ?? 0) > most) return void response.writeHead(413, { connection: 'close' }).end();
    let seen = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _, done) {
        seen += chunk.length;
        done(seen > most ? new Error('The request is too large.') : null, chunk);
      },
    });
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const headers = new Headers();
    for (const [k, v] of Object.entries(request.headers)) if (typeof v === 'string') headers.set(k, v);
    // Di belakang alamat perusahaan, komputer asalnya ada di catatan terakhir yang ditulis perantaranya.
    const passed = own ? String(request.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
    const answer = await app(new Request(url, { method: request.method, headers, ...(hasBody ? { body: Readable.toWeb(request.pipe(counted)) as unknown as BodyInit, duplex: 'half' } : {}) }), passed || request.socket.remoteAddress || '');
    headersFor(response, url.pathname);
    answer.headers.forEach((v, k) => k !== 'set-cookie' && response.setHeader(k, v));
    const set = answer.headers.getSetCookie();
    if (set.length) response.setHeader('set-cookie', set);
    const squeeze = answer.body && squeezes(request) && /json/.test(answer.headers.get('content-type') ?? '');
    if (squeeze) response.setHeader('content-encoding', 'gzip');
    response.writeHead(answer.status);
    if (!answer.body) return void response.end();
    const body = Readable.fromWeb(answer.body as ReadableStream);
    // Pembaca yang pergi di tengah jalan menghentikan pembacaan database-nya.
    response.once('close', () => body.destroy());
    body.once('error', () => response.destroy());
    if (squeeze) body.pipe(createGzip({ level: 4 })).pipe(response);
    else body.pipe(response);
  };

  return (request, response) => {
    const host = String(request.headers.host ?? '');
    // Server di komputer sendiri hanya menjawab bila dipanggil dengan nama komputer itu, bukan lewat nama situs lain.
    if (isLocal(settings.host) && !own && !isLocal(host.replace(/:\d+$/, '').replace(/^\[|\]$/g, ''))) return void response.writeHead(421).end();
    let url: URL;
    let path: string;
    try {
      url = new URL(request.url ?? '/', `${settings.https ? 'https' : 'http'}://${host || 'localhost'}`);
      path = decodeURIComponent(url.pathname);
    } catch {
      return void response.writeHead(400).end();
    }
    if (path.startsWith('/api/') || path === '/publish.json') {
      sendAnswer(request, response, url).catch(() => (response.headersSent ? response.destroy() : void response.writeHead(500).end()));
    } else if (request.method === 'GET' || request.method === 'HEAD') sendFile(request, response, path === '/' ? '/index.html' : path);
    else response.writeHead(405).end();
  };
}

export function listen(settings: Settings, listener: RequestListener): Promise<Server> {
  const server = settings.https ? createSecureServer({ cert: readFileSync(settings.https.certificate), key: readFileSync(settings.https.key) }, listener) : createServer(listener);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(settings.port, settings.host, () => resolve(server));
  });
}
