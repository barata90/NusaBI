import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Accounts, goodName, hashPassword, newPassword } from './accounts';
import { createApp } from './app';
import type { Database } from './databases/types';
import { createListener, listen } from './http';
import { Mailer } from './mailer';
import { addressOf, commentMessage, deliver, sendMessages } from './messages';
import { messageOf, Reports } from './reports';
import { Scheduler } from './scheduler';
import { loadSettings, openDatabase, readSettings, type Settings } from './settings';

/**
 * NusaBI untuk tim. Satu program yang dijalankan di komputer perusahaan: `node server/dist/main.js`.
 * Perintah lain: `check` (mencoba semua sambungan), `password <nama>` (kata sandi baru), `refresh <laporan>`.
 */

// Tanggal dari database dibaca tanpa pergeseran zona waktu; zona waktu perusahaan hanya dipakai untuk jadwal dan pesan.
process.env.TZ = 'UTC';

const HELP = `NusaBI for a team

  node server/dist/main.js [settings.json]            start the server
  node server/dist/main.js check [settings.json]      try every database connection
  node server/dist/main.js password <name> [settings.json]   make a new password for a person
  node server/dist/main.js refresh <report> [settings.json]  update the data of one report now

Without a file name, the settings are read from nusabi-server.json.`;

function settingsFrom(path: string | undefined): Settings {
  const file = resolve(path ?? process.env.NUSABI_SETTINGS ?? 'nusabi-server.json');
  if (existsSync(file)) return loadSettings(file);
  if (path || process.env.NUSABI_SETTINGS) throw new Error(`There is no file ${file}.`);
  return readSettings({}, process.cwd());
}

async function open(settings: Settings) {
  const databases: Record<string, Database> = {};
  for (const [name, d] of Object.entries(settings.databases)) databases[name] = openDatabase(d);
  const accounts = await Accounts.open(settings.store, settings.company);
  const reports = new Reports(settings, (name) => (Object.hasOwn(databases, name) ? databases[name]! : null));
  await reports.start();
  return { databases, accounts, reports };
}

async function start(settings: Settings): Promise<void> {
  const { databases, accounts, reports } = await open(settings);
  if (accounts.count === 0 && !Object.values(settings.people).some((p) => p.admin)) {
    const once = newPassword();
    await accounts.put('admin', { title: 'Admin', admin: true, edits: true, password: await hashPassword(once), change: true });
    console.log(`\nFirst sign-in\n  name      admin\n  password  ${once}\nYou choose your own password after that. This one is shown only now.\n`);
  }
  for (const [name, p] of Object.entries(settings.people)) {
    if (!accounts.find(name)) await accounts.put(name, { title: p.title ?? name, admin: p.admin ?? false, edits: p.edits ?? false, reads: p.reads ?? {}, ...(p.email ? { email: p.email } : {}), password: await hashPassword(p.password) });
  }
  const scheduler = new Scheduler(reports, settings.timezone);
  const mailer = settings.mail ? new Mailer({ ...settings, mail: settings.mail }, reports, accounts) : undefined;
  reports.onRun = (info, run, at, again) => {
    if (!again) console.log(`${new Date().toISOString()} ${info.id}: ${run.state}, ${run.rows} rows, ${run.seconds} s${run.problems.map((p) => `\n  ${p.what}: ${p.text}`).join('')}`);
    if (!again) void sendMessages(settings, info, run, at, console.error, mailer?.send.bind(mailer));
    if (run.state === 'done') void mailer?.afterUpdate(info.id).then((n) => n && console.log(`${new Date().toISOString()} ${info.id}: ${n} mails sent`), (e: unknown) => console.error(messageOf(e)));
  };
  const app = createApp({ settings, accounts, reports, databases, assistant: process.env, ...(mailer ? { mailer } : {}), scheduled: () => scheduler.plan(), commented: (id, comment, writer) => void deliver(settings, commentMessage(settings, reports.info(id), comment, writer), 'comment', console.error, mailer?.send.bind(mailer)) });
  const folder = process.env.NUSABI_APP ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
  if (!existsSync(join(folder, 'index.html'))) throw new Error(`The app is not built yet: run "npm run build" first (looked in ${resolve(folder)}).`);
  const server = await listen(settings, createListener(settings, resolve(folder), app));
  for (const [id, r] of Object.entries(settings.reports)) {
    const text = await readFile(r.file, 'utf8');
    const known = reports.list().find((x) => x.id === id);
    if (known && text === (await reports.source(id).catch(() => null))) {
      // Judul dan jadwal di pengaturan tetap berlaku, juga bila berkas laporannya sama.
      if (JSON.stringify([known.title, known.schedule, known.live ?? null]) !== JSON.stringify([r.title, r.schedule ?? null, r.live ?? null])) await reports.setInfo({ ...known, title: r.title, schedule: r.schedule ?? null, live: r.live });
      continue;
    }
    await reports.publish(id, r.title, r.schedule ?? null, text, 'settings', r.live ?? null);
    void reports.refresh(id, 'settings').catch(() => undefined);
  }
  await scheduler.start();
  // Sesudah server dimulai ulang, halamannya dihitung lagi sebelum pembaca pertama datang.
  for (const r of reports.list()) void reports.warm(r.id);
  console.log(`NusaBI is ready at ${addressOf(settings)}`);
  const stop = () => {
    scheduler.stop();
    server.close();
    server.closeIdleConnections();
    void reports
      .closeAll()
      .then(() => mailer?.close())
      .finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

async function main(args: string[]): Promise<void> {
  const [command, ...rest] = args;
  if (command === '--help' || command === 'help') return console.log(HELP);
  if (command === 'check') {
    const settings = settingsFrom(rest[0]);
    let failed = false;
    for (const [name, d] of Object.entries(settings.databases)) {
      try {
        console.log(`${name} (${d.type}): ${(await openDatabase(d).tables()).length} tables`);
      } catch (e) {
        failed = true;
        console.log(`${name} (${d.type}): ${messageOf(e)}`);
      }
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }
  if (command === 'password') {
    const [name, file] = rest;
    if (!goodName(name)) throw new Error('Write the name of the person: password <name>');
    const { accounts } = await open(settingsFrom(file));
    const once = newPassword();
    const known = accounts.find(name);
    await accounts.put(name, { password: await hashPassword(once), change: true, ...(known ? {} : { admin: true, edits: true }) });
    return console.log(`${name}: ${once}\nIt works once. Restart the server if it is running.`);
  }
  if (command === 'refresh') {
    const [id, file] = rest;
    const { reports } = await open(settingsFrom(file));
    const run = await reports.refresh(id ?? '', null);
    console.log(JSON.stringify(run, null, 1));
    process.exitCode = run.state === 'done' ? 0 : 1;
    return reports.closeAll();
  }
  await start(settingsFrom(command));
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(messageOf(e));
  process.exitCode = 1;
});
