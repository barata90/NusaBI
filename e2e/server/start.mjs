/** Menjalankan server contoh di folder sementara, dengan laporan dan akun yang selalu sama di awal uji. */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'nusabi-e2e-'));
const node = [process.execPath, '--disable-warning=ExperimentalWarning'];
execFileSync(node[0], [node[1], 'server/example/prepare.mjs', join(folder, 'data')], { stdio: 'inherit' });
const settings = JSON.parse(readFileSync('server/example/nusabi-server.json', 'utf8'));
settings.port = Number(process.argv[2] ?? 8181);
settings.databases.berkas.path = resolve('samples');
writeFileSync(join(folder, 'nusabi-server.json'), JSON.stringify(settings));
const server = spawn(node[0], [node[1], 'server/dist/main.js', join(folder, 'nusabi-server.json')], { stdio: 'inherit' });
const stop = () => server.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('exit', (code) => {
  rmSync(folder, { recursive: true, force: true });
  process.exit(code ?? 0);
});
