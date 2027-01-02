#!/usr/bin/env node
/**
 * Server statis kecil untuk folder dist/ yang menerapkan header dari public/_headers
 * (format Cloudflare Pages). Dipakai e2e agar aplikasi diuji di bawah CSP produksi.
 * Pemakaian: node scripts/serve-dist.mjs [port]
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist');
const port = Number(process.argv[2] ?? 4173);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      current = { pattern: raw.trim(), headers: [] };
      rules.push(current);
    } else if (current) {
      const i = raw.indexOf(':');
      current.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]);
    }
  }
  return rules;
}

const rules = parseHeaders(readFileSync(join(root, '_headers'), 'utf8'));
const matches = (pattern, path) =>
  pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path;

createServer((req, res) => {
  let path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  if (path === '/') path = '/index.html';
  const file = normalize(join(root, path));
  const target = file.startsWith(root) && existsSync(file) && statSync(file).isFile() ? file : join(root, 'index.html');
  const servedPath = target === join(root, 'index.html') ? '/index.html' : path;
  for (const rule of rules) {
    if (matches(rule.pattern, servedPath)) for (const [k, v] of rule.headers) res.setHeader(k, v);
  }
  res.setHeader('Content-Type', TYPES[extname(target)] ?? 'application/octet-stream');
  createReadStream(target).pipe(res);
}).listen(port, () => console.log(`NusaBI dist di http://localhost:${port}`));
