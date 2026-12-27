import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { bigquery, databricks, snowflake, type BigquerySettings, type DatabricksSettings, type SnowflakeSettings } from './databases/cloud';
import { duckdbFile, folder, web, type DuckdbSettings, type FolderSettings, type WebSettings } from './databases/files';
import { mysqlDatabase, type MysqlSettings } from './databases/mysql';
import { oracle, type OracleSettings } from './databases/oracle';
import { postgres, type PostgresSettings } from './databases/postgres';
import { sqlite, type SqliteSettings } from './databases/sqlite';
import { sqlServer, type SqlServerSettings } from './databases/sqlserver';
import type { Database } from './databases/types';
import { isLive, isSchedule, type Schedule } from './schedule';

/**
 * Pengaturan server, satu berkas JSON yang dibaca saat program dimulai. Nilai yang diawali `$` diambil dari variabel
 * lingkungan, sehingga kata sandi tidak perlu ditulis di berkas.
 */
export type DatabaseSettings = { title?: string } & (
  | ({ type: 'postgres' } & PostgresSettings)
  | ({ type: 'mysql' } & MysqlSettings)
  | ({ type: 'sqlserver' } & SqlServerSettings)
  | ({ type: 'oracle' } & OracleSettings)
  | ({ type: 'snowflake' } & SnowflakeSettings)
  | ({ type: 'bigquery' } & BigquerySettings)
  | ({ type: 'databricks' } & DatabricksSettings)
  | ({ type: 'sqlite' } & SqliteSettings)
  | ({ type: 'duckdb' } & DuckdbSettings)
  | ({ type: 'folder' } & FolderSettings)
  | ({ type: 'web' } & WebSettings)
);

export interface MessageSettings {
  /** `mail` memakai server email di bawah `mail`; alamatnya boleh beberapa, dipisah koma. */
  type: 'teams' | 'slack' | 'webhook' | 'mail';
  address: string;
  /** Kapan pesan dikirim; bawaan hanya saat ada masalah. */
  when?: Array<'problem' | 'done' | 'comment'>;
}

/** Server email perusahaan (SMTP), untuk ringkasan harian dan peringatan. */
export interface MailSettings {
  host: string;
  /** 587 (bawaan) memulai enkripsi sesudah tersambung, 465 langsung terenkripsi. */
  port?: number;
  user?: string;
  password?: string;
  /** Pengirimnya, mis. "Laporan <laporan@contoh.id>" */
  from: string;
  /** Untuk server email di dalam jaringan kantor yang tidak mengenal enkripsi. Tidak dapat dipakai bersama kata sandi. */
  withoutEncryption?: boolean;
}

export interface CompanySettings {
  /** Nama di tombol masuk, mis. "Microsoft". */
  name: string;
  /** Alamat penyedia akun, mis. https://login.microsoftonline.com/<tenant>/v2.0 */
  issuer: string;
  client: string;
  secret: string;
  /** Kelompok di perusahaan dan laporan yang boleh dibacanya; `*` berarti semua baris, selain itu nama peran. */
  groups?: Record<string, { reads?: Record<string, string>; edits?: boolean; admin?: boolean }>;
}

export interface Settings {
  title: string;
  /** Folder dengan `look.css`, huruf, dan gambar perusahaan; dimuat di semua layar pembaca. */
  look?: string;
  language: 'id' | 'en';
  /** Tempat laporan, data, dan akun disimpan. */
  store: string;
  host: string;
  port: number;
  /** Alamat yang dibuka pembaca, bila server ada di belakang alamat lain, mis. https://laporan.contoh.id */
  address?: string;
  https?: { certificate: string; key: string };
  timezone: string;
  databases: Record<string, DatabaseSettings>;
  company?: CompanySettings;
  messages: MessageSettings[];
  mail?: MailSettings;
  /** Laporan yang disimpan di Git bersama pengaturan ini; diterbitkan saat server dimulai bila berkasnya berubah. */
  reports: Record<string, { title: string; file: string; schedule?: Schedule; live?: number }>;
  /** Akun yang dibuat bila belum ada. Kata sandinya sebaiknya dari variabel lingkungan. */
  people: Record<string, { title?: string; password: string; email?: string; admin?: boolean; edits?: boolean; reads?: Record<string, string> }>;
  limits: { rows: number; seconds: number; threads?: number; memory?: string };
}

export class SettingsError extends Error {}

const NEEDS: Record<DatabaseSettings['type'], string[]> = {
  postgres: ['host', 'database', 'user'],
  mysql: ['host', 'database', 'user'],
  sqlserver: ['host', 'database', 'user'],
  oracle: ['host', 'database', 'user'],
  snowflake: ['account', 'database', 'warehouse', 'user'],
  bigquery: ['project'],
  databricks: ['host', 'warehouse', 'catalog', 'token'],
  sqlite: ['path'],
  duckdb: ['path'],
  folder: ['path'],
  web: ['addresses'],
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Mengganti `$NAMA` dengan isi variabel lingkungan, di mana pun letaknya. */
function filled(v: unknown, env: NodeJS.ProcessEnv, path: string): unknown {
  if (typeof v === 'string' && /^\$[A-Z_][A-Z0-9_]*$/.test(v)) {
    const value = env[v.slice(1)];
    if (value === undefined) throw new SettingsError(`${path}: the environment variable ${v.slice(1)} is not set.`);
    return value;
  }
  if (Array.isArray(v)) return v.map((x, i) => filled(x, env, `${path}[${i}]`));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x, env, path ? `${path}.${k}` : k)]));
  return v;
}

export const isLocal = (host: string) => host === 'localhost' || host === '::1' || /^127\./.test(host);

export function readSettings(raw: unknown, base: string, env: NodeJS.ProcessEnv = process.env): Settings {
  const s = filled(raw, env, '') as Obj;
  if (!isObj(s)) throw new SettingsError('The settings must be a JSON object.');
  const databases = (s.databases ?? {}) as Record<string, Obj>;
  for (const [name, d] of Object.entries(databases)) {
    const needs = isObj(d) && typeof d.type === 'string' ? NEEDS[d.type as DatabaseSettings['type']] : undefined;
    if (!needs) throw new SettingsError(`databases.${name}.type must be one of ${Object.keys(NEEDS).join(', ')}.`);
    for (const key of needs) if (!d[key]) throw new SettingsError(`databases.${name}.${key} is missing.`);
    // Alamat berkas dihitung dari letak berkas pengaturan.
    if (typeof d.path === 'string') d.path = resolve(base, d.path);
  }
  for (const [id, r] of Object.entries((s.reports ?? {}) as Record<string, Obj>)) {
    if (!r.title || !r.file) throw new SettingsError(`reports.${id} needs a title and a file.`);
    if (r.schedule !== undefined && !isSchedule(r.schedule)) throw new SettingsError(`reports.${id}.schedule must look like { "at": "06:30" } or { "minutes": 60 }.`);
    if (r.live !== undefined && !isLive(r.live)) throw new SettingsError(`reports.${id}.live is a number of minutes from 1 to 60.`);
  }
  const timezone = String(s.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new SettingsError(`timezone: ${timezone} is not known. Write it like Asia/Jakarta.`);
  }
  const mail = s.mail as Obj | undefined;
  if (mail) for (const key of ['host', 'from']) if (!mail[key]) throw new SettingsError(`mail.${key} is missing.`);
  const messages = (s.messages ?? []) as MessageSettings[];
  if (!mail && messages.some((m) => m.type === 'mail')) throw new SettingsError('A message of the type "mail" needs the settings of the mail server under "mail".');
  const https = s.https as Settings['https'];
  const out: Settings = {
    title: String(s.title ?? 'NusaBI'),
    ...(s.look ? { look: resolve(base, String(s.look)) } : {}),
    language: s.language === 'id' ? 'id' : 'en',
    store: resolve(base, String(s.store ?? 'store')),
    host: String(s.host ?? '127.0.0.1'),
    port: Number(s.port ?? 8080),
    ...(s.address ? { address: String(s.address).replace(/\/$/, '') } : {}),
    ...(https ? { https: { certificate: resolve(base, https.certificate), key: resolve(base, https.key) } } : {}),
    timezone,
    databases: databases as unknown as Settings['databases'],
    ...(s.company ? { company: s.company as CompanySettings } : {}),
    messages,
    ...(mail ? { mail: mail as unknown as MailSettings } : {}),
    reports: Object.fromEntries(Object.entries((s.reports ?? {}) as Settings['reports']).map(([id, r]) => [id, { ...r, file: resolve(base, r.file) }])),
    people: (s.people ?? {}) as Settings['people'],
    limits: { rows: 200_000, seconds: 60, ...(s.limits as object) },
  };
  // Kata sandi tidak boleh lewat jaringan tanpa enkripsi. Di dalam wadah Docker yang hanya terbuka untuk komputer ini,
  // `withoutEncryption` menyatakan bahwa hal itu memang disengaja.
  if (!isLocal(out.host) && !out.https && !out.address?.startsWith('https://') && s.withoutEncryption !== true) {
    throw new SettingsError('Other computers can reach this address, so it needs encryption: set "https" with a certificate, or "address" with the https address in front of this server. Only if nobody else can reach it, set "withoutEncryption" to true.');
  }
  return out;
}

export const loadSettings = (path: string) => readSettings(JSON.parse(readFileSync(path, 'utf8')), dirname(resolve(path)));

export function openDatabase(s: DatabaseSettings): Database {
  switch (s.type) {
    case 'postgres':
      return postgres(s);
    case 'mysql':
      return mysqlDatabase(s);
    case 'sqlserver':
      return sqlServer(s);
    case 'oracle':
      return oracle(s);
    case 'snowflake':
      return snowflake(s);
    case 'bigquery':
      return bigquery(s);
    case 'databricks':
      return databricks(s);
    case 'sqlite':
      return sqlite(s);
    case 'duckdb':
      return duckdbFile(s);
    case 'folder':
      return folder(s);
    case 'web':
      return web(s);
  }
}
