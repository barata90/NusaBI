import { appendFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describeRelation } from '../../src/engine/import/importer';
import { QueryCache } from '../../src/engine/queryCache';
import type { QueryResult } from '../../src/engine/result';
import { quoteIdent, quoteString } from '../../src/engine/sql';
import { materializeAll, rawTableName } from '../../src/engine/transform/materialize';
import { finishedTable, roleSelects } from '../../src/govern/access';
import { readRule, ruleProblem, ruleSql, type RuleResult } from '../../src/govern/quality';
import { ruleText, ruleWhere } from '../../src/govern/words';
import { localeOf, translate, type Lang, type MessageKey, type Params } from '../../src/i18n';
import { isGeneratedTable, sqlTypeForDataType, type TableMeta } from '../../src/model/types';
import { decodeTableData, parseReportText, type ReportFile } from '../../src/report/serialize';
import type { Database } from './databases/types';
import { readJson, writeJson, writeText } from './files';
import { loadIpc } from './fileLoader';
import { loadSource, type LoadResult } from './load';
import { NativeDb } from './native';
import { localDate, type Schedule } from './schedule';
import type { Settings } from './settings';
import { askPage, type ContentSource } from '../../src/output/pageContent';

/**
 * Laporan di server: susunannya, datanya, dan pembaruannya. Setiap pembaruan menulis data baru di folder sendiri, menjalankan
 * langkah dan aturan yang sama seperti di browser, dan baru menggantikan data lama bila semuanya beres. Pembaca tidak pernah
 * melihat data yang setengah jadi atau melanggar aturan penting.
 */
export interface ReportInfo {
  id: string;
  title: string;
  schedule: Schedule | null;
  /** Yang menerbitkan dan kapan. */
  by: string;
  at: string;
}

export interface Problem {
  /** `rule`: aturan data; `source`: sumbernya tidak terbaca; `step`: langkah transformasi gagal; `values`: nilai yang tidak terbaca. */
  kind: 'rule' | 'source' | 'step' | 'values';
  /** Apa yang bermasalah, mis. nama tabel dan kolom. */
  what: string;
  text: string;
  /** Data baru tidak dipakai karena ini. */
  stops: boolean;
}

export interface Run {
  id: string;
  started: string;
  seconds: number;
  /** `done`: data baru dipakai; `held`: aturan penting dilanggar; `failed`: tidak selesai. */
  state: 'done' | 'held' | 'failed';
  rows: number;
  /** Siapa yang menekan tombolnya; null bila menurut jadwal. */
  by: string | null;
  rules: { ok: number; all: number };
  problems: Problem[];
}

interface Current {
  run: string;
  at: string;
  /** Tabel jadi menurut peran (`*` = semua baris), dan nama setiap peran. */
  tables: Record<string, TableMeta[]>;
  roles: Record<string, string>;
  rules: Record<string, RuleResult | 'gone'>;
}

export interface OpenedReport {
  file: ReportFile;
  at: string;
  role: string | null;
  rules: Current['rules'];
}

export class ReportError extends Error {
  constructor(readonly code: 'notFound' | 'noData' | 'badFile') {
    super(code);
  }
}

export const goodId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,59}$/.test(id);

export const idFor = (title: string, taken: (id: string) => boolean): string => {
  const base = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'report';
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!taken(id)) return id;
  }
};

const fileOf = (role: string) => (role === '*' ? 'all.duckdb' : `role-${role.replace(/[^\w-]/g, '_')}.duckdb`);
const KEEP_VERSIONS = 20;
const KEEP_RUNS = 200;

export class Reports {
  private infos: ReportInfo[] = [];
  private readonly running = new Map<string, Promise<Run>>();
  /** Berkas data yang sedang terbuka untuk pembaca. */
  private readonly open = new Map<string, { db: Promise<NativeDb>; cache: QueryCache; used: number }>();
  /** Halaman yang sedang dihitung lebih dulu, satu laporan sekaligus. */
  private warming: Promise<unknown> = Promise.resolve();
  private closing = false;
  /** Dipanggil sesudah setiap pembaruan, mis. untuk mengirim pesan. */
  onRun: (info: ReportInfo, run: Run, dataAt: string | null) => void = () => undefined;

  constructor(
    private readonly settings: Settings,
    private readonly databaseOf: (name: string) => Database | null,
  ) {}

  private path = (...parts: string[]) => join(this.settings.store, 'reports', ...parts);
  private say = (key: MessageKey, params?: Params) => translate(this.settings.language as Lang, key, params);

  async start(): Promise<void> {
    await mkdir(this.path(), { recursive: true });
    for (const entry of await readdir(this.path(), { withFileTypes: true })) {
      if (!entry.isDirectory() || !goodId(entry.name)) continue;
      const info = await readJson<ReportInfo | null>(this.path(entry.name, 'info.json'), null);
      if (info) this.infos.push(info);
    }
    this.infos.sort((a, b) => a.title.localeCompare(b.title));
  }

  list = (): ReportInfo[] => this.infos;
  info(id: string): ReportInfo {
    const info = this.infos.find((r) => r.id === id);
    if (!info) throw new ReportError('notFound');
    return info;
  }

  /** Peran yang tersedia di setiap laporan. */
  async roles(): Promise<Record<string, Array<{ id: string; name: string }>>> {
    const out: Record<string, Array<{ id: string; name: string }>> = {};
    for (const r of this.infos) out[r.id] = Object.entries((await this.current(r.id))?.roles ?? {}).map(([id, name]) => ({ id, name }));
    return out;
  }

  current = (id: string) => readJson<Current | null>(this.path(id, 'current.json'), null);
  runs = async (id: string): Promise<Run[]> => (await readJson<Run[]>(this.path(id, 'runs.json'), [])).reverse();
  isRunning = (id: string) => this.running.has(id);

  /** Berkas laporan utuh, untuk disunting lagi. */
  async source(id: string, version?: string): Promise<string> {
    this.info(id);
    if (version !== undefined && !/^[\d-]+$/.test(version)) throw new ReportError('notFound');
    return readFile(version === undefined ? this.path(id, 'report.json') : this.path(id, 'versions', `${version}.json`), 'utf8').catch(() => {
      throw new ReportError('notFound');
    });
  }

  async versions(id: string): Promise<Array<{ id: string; at: string; by: string }>> {
    this.info(id);
    return (await readJson<Array<{ id: string; at: string; by: string }>>(this.path(id, 'versions.json'), [])).reverse();
  }

  /** Menerbitkan laporan baru atau versi berikutnya. Datanya dimuat oleh pembaruan yang langsung menyusul. */
  async publish(id: string, title: string, schedule: Schedule | null, text: string, by: string): Promise<ReportInfo> {
    try {
      parseReportText(text);
    } catch {
      throw new ReportError('badFile');
    }
    const at = new Date().toISOString();
    const version = at.replace(/\D/g, '');
    const versions = await readJson<Array<{ id: string; at: string; by: string }>>(this.path(id, 'versions.json'), []);
    await writeText(this.path(id, 'versions', `${version}.json`), text);
    const all = [...versions, { id: version, at, by }];
    for (const old of all.slice(0, -KEEP_VERSIONS)) await rm(this.path(id, 'versions', `${old.id}.json`), { force: true });
    await writeJson(this.path(id, 'versions.json'), all.slice(-KEEP_VERSIONS));
    await writeText(this.path(id, 'report.json'), text);
    return this.setInfo({ id, title, schedule, by, at });
  }

  async setInfo(info: ReportInfo): Promise<ReportInfo> {
    await writeJson(this.path(info.id, 'info.json'), info);
    this.infos = [...this.infos.filter((r) => r.id !== info.id), info].sort((a, b) => a.title.localeCompare(b.title));
    return info;
  }

  async remove(id: string): Promise<void> {
    this.info(id);
    await this.running.get(id)?.catch(() => undefined);
    this.infos = this.infos.filter((r) => r.id !== id);
    await this.release(id);
    await rm(this.path(id), { recursive: true, force: true });
  }

  // -------------------------------------------------------------- Membaca

  async opened(id: string, role: string): Promise<OpenedReport> {
    const info = this.info(id);
    const current = await this.current(id);
    if (!current) throw new ReportError('noData');
    const file = parseReportText(await this.source(id));
    const named = role === '*' ? null : (current.roles[role] ?? null);
    const tables = current.tables[role];
    // Peran yang sudah tidak ada di laporan tidak membuka apa pun.
    if (!tables) throw new ReportError('noData');
    delete file.data;
    const govern = file.model.govern && { ...file.model.govern, roles: [] };
    return { file: { ...file, name: info.title, model: { ...file.model, tables, ...(govern ? { govern } : {}) } }, at: current.at, role: named, rules: current.rules };
  }

  /** Query dari pembaca, dijalankan atas berkas yang hanya berisi baris perannya. */
  async ask(id: string, role: string, sql: string): Promise<{ result: QueryResult; run: string }> {
    this.info(id);
    const current = await this.current(id);
    if (!current?.tables[role]) throw new ReportError('noData');
    return { result: await (await this.data(id, current.run, role)).query(sql, 0), run: current.run };
  }

  /** Data sebuah peran, beserta jawaban yang sudah pernah dihitung. */
  private async data(id: string, run: string, role: string): Promise<QueryCache> {
    const key = `${id}/${run}/${role}`;
    let entry = this.open.get(key);
    if (!entry) {
      const { threads, memory } = this.settings.limits;
      const db = NativeDb.open(this.path(id, 'data', run, fileOf(role)), { locked: true, threads, memory });
      entry = { db, cache: new QueryCache({ query: async (sql) => (await db).ask(sql, this.settings.limits) }, 2000, 20_000), used: 0 };
      this.open.set(key, entry);
      db.catch(() => this.open.delete(key));
      await this.closeIdle();
    }
    entry.used = Date.now();
    return entry.cache;
  }

  private async content(id: string, current: Current, role: string, file: ReportFile): Promise<ContentSource> {
    const cache = await this.data(id, current.run, role);
    return { model: { ...file.model, tables: current.tables[role]! }, reportFilters: file.report.filters ?? [], today: localDate(new Date(), this.settings.timezone), run: (sql) => cache.query(sql, 0) };
  }

  /** Isi laporan untuk sebuah peran, mis. untuk disusun menjadi surel. */
  async contentFor(id: string, role: string): Promise<{ file: ReportFile; at: string; source: ContentSource } | null> {
    const current = await this.current(id);
    if (!current?.tables[role]) return null;
    const file = parseReportText(await this.source(id));
    return { file, at: current.at, source: await this.content(id, current, role, file) };
  }

  /** Menghitung setiap halaman lebih dulu, untuk semua baris dan setiap peran. Berjalan di belakang, satu query sekaligus. */
  warm(id: string): Promise<void> {
    const work = this.warming.then(async () => {
      const current = await this.current(id);
      if (!current || this.closing) return;
      const file = parseReportText(await this.source(id));
      const stop = Date.now() + 600_000;
      for (const role of Object.keys(current.tables)) {
        const source = await this.content(id, current, role, file);
        const stopped = () => this.closing || Date.now() > stop || !this.open.has(`${id}/${current.run}/${role}`);
        for (const page of file.report.pages) await askPage(source, page, stopped);
      }
    });
    this.warming = work.catch(() => undefined);
    return work.catch(() => undefined);
  }

  private async closeIdle(most = 24): Promise<void> {
    const idle = [...this.open].sort((a, b) => a[1].used - b[1].used);
    for (const [key, entry] of idle.slice(0, Math.max(0, idle.length - most))) {
      this.open.delete(key);
      setTimeout(() => void entry.db.then((db) => db.close()).catch(() => undefined), 60_000).unref();
    }
  }

  private async release(id: string, except?: string): Promise<void> {
    for (const [key, entry] of [...this.open]) {
      if (!key.startsWith(`${id}/`) || (except && key.startsWith(`${id}/${except}/`))) continue;
      this.open.delete(key);
      // Query yang sedang berjalan diberi waktu selesai sebelum berkasnya ditutup.
      setTimeout(() => void entry.db.then((db) => db.close()).catch(() => undefined), this.settings.limits.seconds * 1000).unref();
    }
  }

  async closeAll(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([...this.running.values(), this.warming]);
    for (const entry of this.open.values()) await entry.db.then((db) => db.close()).catch(() => undefined);
    this.open.clear();
  }

  // -------------------------------------------------------------- Pembaruan

  /** Memperbarui data sebuah laporan. Permintaan kedua saat masih berjalan menunggu hasil yang sama. */
  refresh(id: string, by: string | null): Promise<Run> {
    const already = this.running.get(id);
    if (already) return already;
    const info = this.info(id);
    const run = this.update(info, by).finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  private async update(info: ReportInfo, by: string | null): Promise<Run> {
    const started = new Date();
    const id = started.toISOString().replace(/\D/g, '');
    const dir = this.path(info.id, 'data', id);
    const run: Run = { id, started: started.toISOString(), seconds: 0, state: 'done', rows: 0, by, rules: { ok: 0, all: 0 }, problems: [] };
    let db: NativeDb | null = null;
    try {
      await mkdir(dir, { recursive: true });
      const file = parseReportText(await this.source(info.id));
      const { threads, memory } = this.settings.limits;
      db = await NativeDb.open(join(dir, fileOf('*')), { threads, memory });
      const tables = await this.build(db, file, run);
      const rules = await this.check(db, file, tables, run);
      if (run.problems.some((p) => p.stops)) run.state = run.problems.some((p) => p.stops && p.kind !== 'rule') ? 'failed' : 'held';
      else {
        run.rows = tables.reduce((n, t) => n + t.rowCount, 0);
        const perRole = await this.split(db, dir, file, tables);
        await db.exec('CHECKPOINT');
        db.close();
        db = null;
        await writeJson(this.path(info.id, 'current.json'), { run: id, at: run.started, tables: perRole, roles: Object.fromEntries((file.model.govern?.roles ?? []).map((r) => [r.id, r.name])), rules } satisfies Current);
      }
    } catch (e) {
      run.state = 'failed';
      if (!run.problems.some((p) => p.stops)) run.problems.push({ kind: 'source', what: info.title, text: messageOf(e), stops: true });
    }
    db?.close();
    run.seconds = Math.round((Date.now() - started.getTime()) / 100) / 10;
    if (run.state === 'done') {
      await this.release(info.id, id);
      void this.warm(info.id);
    }
    await this.sweep(info.id, run.state === 'done' ? id : null);
    const before = await readJson<Run[]>(this.path(info.id, 'runs.json'), []);
    await writeJson(this.path(info.id, 'runs.json'), [...before, run].slice(-KEEP_RUNS));
    this.onRun(info, run, (await this.current(info.id))?.at ?? null);
    return run;
  }

  /** Data mentah dari setiap sumber, lalu semua langkah transformasi. */
  private async build(db: NativeDb, file: ReportFile, run: Run): Promise<TableMeta[]> {
    let tables: TableMeta[] = structuredClone(file.model.tables);
    const stop = (kind: Problem['kind'], what: string, text: string) => run.problems.push({ kind, what, text, stops: true });
    for (const table of tables) {
      if (isGeneratedTable(table)) continue;
      const raw = rawTableName(table);
      try {
        const embedded = file.data?.[table.id];
        if (table.source.format === 'database') {
          const wanted = table.source.database!;
          const database = this.databaseOf(wanted.connection);
          if (!database) throw new Error(this.say('team.run.noConnection', { name: wanted.connection }));
          const request = wanted.sql ? { sql: wanted.sql } : { table: wanted.table };
          const direct = !wanted.sql && 'load' in database ? (database as Database & { load(db: NativeDb, table: string, r: typeof request): Promise<LoadResult> }) : null;
          const { lost } = direct ? await direct.load(db, raw, request) : await loadSource(db, raw, await database.read(request));
          for (const [column, n] of Object.entries(lost)) run.problems.push({ kind: 'values', what: `${table.name}[${column}]`, text: this.say('team.run.lost', { n }), stops: false });
        } else if (embedded) await loadIpc(db, raw, await decodeTableData(embedded));
        else throw new Error(this.say('team.run.noData'));
        for (const p of await this.align(db, raw, table)) stop('source', p.what, p.text);
      } catch (e) {
        stop('source', table.name, messageOf(e));
      }
    }
    if (run.problems.some((p) => p.stops)) return tables;
    await materializeAll(
      { query: db.query, exec: db.exec },
      () => tables,
      (id, patch) => void (tables = tables.map((t) => (t.id === id ? { ...t, ...patch } : t))),
    );
    for (const t of tables) for (const issue of t.stepIssues ?? []) stop('step', t.name, this.say('team.run.step', { n: Math.max(1, (t.steps ?? []).findIndex((s) => s.id === issue.stepId) + 1), detail: Object.values(issue.params).join(', ') || issue.code }));
    // Data mentah tidak dibutuhkan lagi, dan tidak boleh ikut terlihat oleh pembaca.
    for (const t of tables) if (!isGeneratedTable(t) && rawTableName(t) !== t.sqlName) await db.exec(`DROP TABLE IF EXISTS ${quoteIdent(rawTableName(t))}`);
    return tables;
  }

  /** Kolom yang dipakai laporan harus tetap ada, dengan tipe yang sama seperti saat laporannya dibuat. */
  private async align(db: NativeDb, raw: string, table: TableMeta): Promise<Array<{ what: string; text: string }>> {
    const out: Array<{ what: string; text: string }> = [];
    const name = quoteIdent(raw);
    const now = await describeRelation(db, `SELECT * FROM ${name}`);
    for (const wanted of table.rawColumns ?? table.columns) {
      const col = now.find((c) => c.name === wanted.name);
      const what = `${table.name}[${wanted.name}]`;
      if (!col) {
        out.push({ what, text: this.say('team.run.columnGone') });
        continue;
      }
      if (col.dataType === wanted.dataType || wanted.dataType === 'other') continue;
      const type = sqlTypeForDataType(wanted.dataType);
      const c = quoteIdent(col.name);
      const [row] = (await db.query(`SELECT count(*) FROM ${name} WHERE ${c} IS NOT NULL AND TRY_CAST(${c} AS ${type}) IS NULL`)).rows;
      if (Number(row?.[0]) > 0) out.push({ what, text: this.say('team.run.typeChanged', { n: Number(row![0]), type: this.say(`type.${wanted.dataType}` as MessageKey) }) });
      else await db.exec(`ALTER TABLE ${name} ALTER ${c} TYPE ${type} USING CAST(${c} AS ${type})`);
    }
    return out;
  }

  private async check(db: NativeDb, file: ReportFile, tables: TableMeta[], run: Run): Promise<Current['rules']> {
    const out: Current['rules'] = {};
    if (run.problems.some((p) => p.stops)) return out;
    const model = { ...file.model, tables };
    const today = localDate(new Date(), this.settings.timezone);
    const locale = localeOf(this.settings.language);
    const rules = file.model.govern?.rules ?? [];
    for (const rule of rules) {
      let result: RuleResult | 'gone' = 'gone';
      if (!ruleProblem(rule, model)) result = await db.query(ruleSql(rule, model, today)).then((r) => readRule(rule, r), () => 'gone' as const);
      out[rule.id] = result;
      if (result !== 'gone' && result.ok) continue;
      const text = ruleText(rule, model, (k, p) => this.say(k, p), locale);
      run.problems.push({ kind: 'rule', what: ruleWhere(rule, model), text: result === 'gone' ? `${text}: ${this.say('q.found.gone')}` : result.bad > 1 ? this.say('team.run.ruleRows', { rule: text, n: result.bad.toLocaleString(locale) }) : text, stops: rule.level === 'stop' });
    }
    run.rules = { ok: Object.values(out).filter((r) => r !== 'gone' && r.ok).length, all: rules.length };
    return out;
  }

  /** Satu berkas per peran, hanya dengan baris yang boleh dilihatnya. */
  private async split(db: NativeDb, dir: string, file: ReportFile, tables: TableMeta[]): Promise<Current['tables']> {
    const out: Current['tables'] = { '*': tables.map(finishedTable) };
    const model = { ...file.model, tables };
    for (const role of file.model.govern?.roles ?? []) {
      const selects = roleSelects(model, role);
      await db.exec(`ATTACH ${quoteString(join(dir, fileOf(role.id)))} AS peran`);
      const counts = new Map<string, number>();
      for (const t of tables) {
        await db.exec(`CREATE TABLE peran.${quoteIdent(t.sqlName)} AS ${selects[t.id] ?? `SELECT * FROM ${quoteIdent(t.sqlName)}`}`);
        counts.set(t.id, Number((await db.query(`SELECT count(*) FROM peran.${quoteIdent(t.sqlName)}`)).rows[0]![0]));
      }
      await db.exec('DETACH peran');
      out[role.id] = tables.map((t) => ({ ...finishedTable(t), rowCount: counts.get(t.id)! }));
    }
    return out;
  }

  /** Data lama dihapus; yang disimpan hanya yang sedang dipakai, dan yang baru saja diganti karena mungkin masih dibaca. */
  private async sweep(id: string, justNow: string | null): Promise<void> {
    const keep = new Set([(await this.current(id))?.run, justNow]);
    const all = (await readdir(this.path(id, 'data')).catch(() => [])).sort();
    const old = all.filter((d) => !keep.has(d));
    const recent = justNow ? old.at(-1) : undefined;
    for (const d of old) if (d !== recent) await rm(this.path(id, 'data', d), { recursive: true, force: true });
  }

  // -------------------------------------------------------------- Pemakaian

  noteOpened = (id: string, person: string) => appendFile(join(this.settings.store, 'opened.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), id, person })}\n`, { mode: 0o600 });

  /** Banyaknya orang dan bukaan per laporan dalam sekian hari terakhir. */
  async usage(days = 30): Promise<Record<string, { opened: number; people: number; last: string }>> {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const text = await readFile(join(this.settings.store, 'opened.jsonl'), 'utf8').catch(() => '');
    const seen = new Map<string, { opened: number; who: Set<string>; last: string }>();
    for (const line of text.split('\n')) {
      if (!line) continue;
      const { at, id, person } = JSON.parse(line) as { at: string; id: string; person: string };
      if (at < since) continue;
      const u = seen.get(id) ?? { opened: 0, who: new Set<string>(), last: at };
      u.opened++;
      u.who.add(person);
      u.last = at;
      seen.set(id, u);
    }
    return Object.fromEntries([...seen].map(([id, u]) => [id, { opened: u.opened, people: u.who.size, last: u.last }]));
  }
}

export const messageOf = (e: unknown) => (e instanceof AggregateError && e.errors[0] instanceof Error ? e.errors[0].message : e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 400);
