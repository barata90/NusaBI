/** Menjalankan server contoh di folder sementara, dengan laporan dan akun yang selalu sama di awal uji. */
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Paket server ada di foldernya sendiri.
const { SMTPServer } = createRequire(resolve('server/package.json'))('smtp-server');
// Letaknya tetap, supaya ujinya dapat mengubah isi database-nya (lihat server.spec.ts).
const folder = join(tmpdir(), `nusabi-e2e-${process.argv[2] ?? 8181}`);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder);
const node = [process.execPath, '--disable-warning=ExperimentalWarning'];
execFileSync(node[0], [node[1], 'server/example/prepare.mjs', join(folder, 'data')], { stdio: 'inherit' });
const settings = JSON.parse(readFileSync('server/example/nusabi-server.json', 'utf8'));
settings.port = Number(process.argv[2] ?? 8181);
settings.databases.berkas.path = resolve('samples');
// Server email percobaan: menerima semuanya dan membuangnya.
const port = settings.port + 1;
const post = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], onData: (stream, _, done) => stream.on('end', done).resume() });
post.listen(port, '127.0.0.1');
settings.mail = { host: '127.0.0.1', port, from: 'NusaMart <laporan@contoh.id>', withoutEncryption: true };
settings.people.direktur.email = 'dewi@contoh.id';
writeFileSync(join(folder, 'nusabi-server.json'), JSON.stringify(settings));
const server = spawn(node[0], [node[1], 'server/dist/main.js', join(folder, 'nusabi-server.json')], { stdio: 'inherit' });
const stop = () => server.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('exit', (code) => {
  rmSync(folder, { recursive: true, force: true });
  process.exit(code ?? 0);
});
