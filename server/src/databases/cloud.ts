import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BATCH, limited, selectOf, type Database, type ReadRequest, type Source, type SourceColumn, type SourceValue, type TableInfo } from './types';

/**
 * Gudang data awan. Ketiganya dibaca lewat antarmuka HTTP resminya, jadi tidak ada paket tambahan: kirim SELECT, tunggu
 * selesai, lalu ambil hasilnya sepotong demi sepotong.
 */

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const url64 = (v: object | Buffer) => (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString('base64url');

/** Token bertanda tangan RS256 dari kunci pribadi. */
function signed(claims: object, key: string, header: object = {}): string {
  const text = `${url64({ alg: 'RS256', typ: 'JWT', ...header })}.${url64(claims)}`;
  return `${text}.${url64(sign('sha256', Buffer.from(text), createPrivateKey(key)))}`;
}

/** Jawaban JSON; pesan kesalahan dari layanannya diteruskan apa adanya. */
async function ask<T>(address: string, init: RequestInit, name: string): Promise<{ status: number; body: T }> {
  const response = await fetch(address, { ...init, signal: AbortSignal.timeout(120_000) });
  const body = (await response.json().catch(() => ({}))) as T & { message?: string; error?: string | { message?: string }; error_description?: string };
  if (!response.ok) {
    const error = typeof body.error === 'object' ? body.error.message : body.error;
    throw new Error(body.message ?? error ?? body.error_description ?? `${name} answered with ${response.status}.`);
  }
  return { status: response.status, body };
}

const pad = (n: number | bigint, w = 2) => String(n).padStart(w, '0');

/** Teks ISO dari detik (atau mikrodetik) sejak 1970. */
function stamp(micros: bigint): string {
  const day = 86_400_000_000n;
  const days = micros >= 0n ? micros / day : -((-micros + day - 1n) / day);
  return `${new Date(Number(days) * 86_400_000).toISOString().slice(0, 10)} ${clock(micros - days * day)}`;
}
function clock(micros: bigint): string {
  const s = micros / 1_000_000n;
  return `${pad(s / 3600n)}:${pad((s / 60n) % 60n)}:${pad(s % 60n)}.${pad(micros % 1_000_000n, 6)}`;
}
/** "1616173619.123456789" menjadi mikrodetik, tanpa melewati bilangan pecahan. */
function microsOfSeconds(text: string): bigint {
  const [whole = '0', part = ''] = text.replace('-', '').split('.');
  const micros = BigInt(whole) * 1_000_000n + BigInt(part.padEnd(6, '0').slice(0, 6) || '0');
  return text.startsWith('-') ? -micros : micros;
}

// ------------------------------------------------------------------ Snowflake

export interface SnowflakeSettings {
  /** Mis. "ab12345.eu-central-1" atau "perusahaan-akun". */
  account: string;
  database: string;
  warehouse: string;
  schema?: string;
  role?: string;
  user: string;
  /** Kunci pribadi (teks PEM), cara yang disarankan Snowflake untuk program. */
  key?: string;
  /** Atau token akses program. */
  token?: string;
  address?: string;
}

interface SnowflakeAnswer {
  statementHandle: string;
  message?: string;
  resultSetMetaData?: { rowType: Array<{ name: string; type: string; precision: number | null; scale: number | null }>; partitionInfo: unknown[] };
  data?: Array<Array<string | null>>;
}

export function snowflake(s: SnowflakeSettings): Database {
  const base = s.address ?? `https://${s.account}.snowflakecomputing.com`;
  const headers = (): Record<string, string> => {
    const common = { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'NusaBI/1.0' };
    if (s.token) return { ...common, authorization: `Bearer ${s.token}`, 'x-snowflake-authorization-token-type': 'PROGRAMMATIC_ACCESS_TOKEN' };
    const who = `${s.account.split('.')[0]!.toUpperCase()}.${s.user.toUpperCase()}`;
    const mark = createHash('sha256').update(createPublicKey(s.key!).export({ type: 'spki', format: 'der' })).digest('base64');
    const now = Math.floor(Date.now() / 1000);
    return { ...common, authorization: `Bearer ${signed({ iss: `${who}.SHA256:${mark}`, sub: who, iat: now, exp: now + 3000 }, s.key!)}`, 'x-snowflake-authorization-token-type': 'KEYPAIR_JWT' };
  };

  const typeOf = (type: string, scale: number | null): SourceColumn['type'] => {
    switch (type.toLowerCase()) {
      case 'fixed':
      case 'number':
        return scale ? 'DOUBLE' : 'BIGINT';
      case 'real':
      case 'float':
      case 'decfloat':
        return 'DOUBLE';
      case 'boolean':
        return 'BOOLEAN';
      case 'date':
        return 'DATE';
      case 'time':
        return 'TIME';
      default:
        return type.toLowerCase().startsWith('timestamp') ? 'TIMESTAMP' : 'VARCHAR';
    }
  };
  /** Tanggal datang sebagai hari sejak 1970, dan waktu sebagai detik; yang berzona waktu diikuti selisihnya. */
  const valueOf = (v: string | null, type: SourceColumn['type']): SourceValue => {
    if (v === null || /^\d{4}-\d\d/.test(v)) return v;
    if (type === 'DATE') return new Date(Number(v) * 86_400_000).toISOString().slice(0, 10);
    if (type === 'TIME') return clock(microsOfSeconds(v));
    return type === 'TIMESTAMP' ? stamp(microsOfSeconds(v.split(' ')[0]!)) : v;
  };

  const run = async (sql: string): Promise<Source> => {
    let { status, body } = await ask<SnowflakeAnswer>(
      `${base}/api/v2/statements`,
      { method: 'POST', headers: headers(), body: JSON.stringify({ statement: sql, timeout: 3600, database: s.database, schema: s.schema, warehouse: s.warehouse, role: s.role }) },
      'Snowflake',
    );
    const handle = body.statementHandle;
    for (let wait = 500; status === 202; wait = Math.min(wait * 1.5, 5000)) {
      await pause(wait);
      ({ status, body } = await ask<SnowflakeAnswer>(`${base}/api/v2/statements/${handle}`, { headers: headers() }, 'Snowflake'));
    }
    const meta = body.resultSetMetaData!;
    const columns = meta.rowType.map((c): SourceColumn => ({ name: c.name, type: typeOf(c.type, c.scale) }));
    const convert = (rows: Array<Array<string | null>>) => rows.map((r) => r.map((v, i) => valueOf(v, columns[i]!.type)));
    const batches = async function* () {
      if (body.data?.length) yield convert(body.data);
      for (let i = 1; i < meta.partitionInfo.length; i++) yield convert((await ask<SnowflakeAnswer>(`${base}/api/v2/statements/${handle}?partition=${i}`, { headers: headers() }, 'Snowflake')).body.data ?? []);
    };
    return { columns, batches: batches() };
  };

  return {
    partly: true,
    async tables() {
      const out: TableInfo[] = [];
      const source = await run(`SELECT table_schema, table_name, table_type, row_count FROM information_schema.tables WHERE table_schema <> 'INFORMATION_SCHEMA' ORDER BY 1, 2`);
      for await (const rows of source.batches) for (const r of rows) out.push({ schema: String(r[0]), name: String(r[1]), kind: String(r[2]).includes('VIEW') ? 'view' : 'table', rows: r[3] === null ? null : Number(r[3]) });
      return out;
    },
    async read(request: ReadRequest) {
      const sql = selectOf(request, (n) => `"${n.replaceAll('"', '""')}"`);
      const source = await run(request.limit === undefined ? sql : `SELECT * FROM (${sql}) LIMIT ${request.limit}`);
      return { columns: source.columns, batches: limited(source.batches, request.limit, () => undefined) };
    },
  };
}

// ------------------------------------------------------------------ BigQuery

export interface BigquerySettings {
  project: string;
  /** Kumpulan data bawaan, supaya nama tabel dapat ditulis tanpa awalan. */
  dataset?: string;
  location?: string;
  /** Isi berkas kunci akun layanan (JSON), atau letak berkasnya. */
  key?: string;
  path?: string;
  address?: string;
}

interface BigqueryField {
  name: string;
  type: string;
  mode?: string;
}
interface BigqueryAnswer {
  jobComplete: boolean;
  jobReference: { jobId: string; location?: string };
  schema?: { fields: BigqueryField[] };
  rows?: Array<{ f: Array<{ v: unknown }> }>;
  pageToken?: string;
}

export function bigquery(s: BigquerySettings): Database {
  const base = `${s.address ?? 'https://bigquery.googleapis.com'}/bigquery/v2/projects/${s.project}`;
  let token: { value: string; until: number } | null = null;
  const headers = async (): Promise<Record<string, string>> => {
    const text = s.key ?? (s.path ? readFileSync(s.path, 'utf8') : null);
    if (!text) return { 'content-type': 'application/json' };
    if (!token || token.until < Date.now() + 60_000) {
      const key = JSON.parse(text) as { client_email: string; private_key: string; private_key_id?: string; token_uri?: string };
      const address = key.token_uri ?? 'https://oauth2.googleapis.com/token';
      const now = Math.floor(Date.now() / 1000);
      const assertion = signed({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/bigquery', aud: address, iat: now, exp: now + 3600 }, key.private_key, { kid: key.private_key_id });
      const { body } = await ask<{ access_token: string; expires_in: number }>(address, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }, 'Google');
      token = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
    }
    return { 'content-type': 'application/json', authorization: `Bearer ${token.value}` };
  };

  const typeOf = (f: BigqueryField): SourceColumn['type'] => {
    if (f.mode === 'REPEATED') return 'VARCHAR';
    switch (f.type) {
      case 'INTEGER':
      case 'INT64':
        return 'BIGINT';
      case 'FLOAT':
      case 'FLOAT64':
      case 'NUMERIC':
      case 'BIGNUMERIC':
        return 'DOUBLE';
      case 'BOOLEAN':
      case 'BOOL':
        return 'BOOLEAN';
      case 'DATE':
        return 'DATE';
      case 'TIME':
        return 'TIME';
      case 'DATETIME':
      case 'TIMESTAMP':
        return 'TIMESTAMP';
      default:
        return 'VARCHAR';
    }
  };
  /** Daftar dan catatan bersarang dibungkus `{ v }` dan `{ f }`; di sini dibuka menjadi JSON biasa. */
  const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map((x) => plain((x as { v?: unknown })?.v)) : v && typeof v === 'object' && 'f' in v ? (v as { f: Array<{ v: unknown }> }).f.map((x) => plain(x.v)) : v);
  const valueOf = (v: unknown, f: BigqueryField): SourceValue => {
    if (v === null || v === undefined) return null;
    if (typeof v === 'object') return JSON.stringify(plain(v));
    const text = String(v);
    // Saat (TIMESTAMP) diminta sebagai mikrodetik; penyedia yang tidak mengenal permintaan itu mengirim detik.
    if (f.type === 'TIMESTAMP') return /^-?\d+$/.test(text) ? stamp(BigInt(text)) : /^\d{4}-/.test(text) ? text.replace('T', ' ') : stamp(BigInt(Math.round(Number(text) * 1_000_000)));
    return text;
  };

  const run = async (sql: string): Promise<Source> => {
    const common = { maxResults: BATCH * 5, timeoutMs: 30_000 };
    let { body } = await ask<BigqueryAnswer>(
      `${base}/queries`,
      { method: 'POST', headers: await headers(), body: JSON.stringify({ query: sql, useLegacySql: false, ...common, formatOptions: { useInt64Timestamp: true }, ...(s.location ? { location: s.location } : {}), ...(s.dataset ? { defaultDataset: { projectId: s.project, datasetId: s.dataset } } : {}) }) },
      'BigQuery',
    );
    const job = body.jobReference;
    const page = async (more: Record<string, string>) => {
      const q = new URLSearchParams({ maxResults: String(common.maxResults), timeoutMs: String(common.timeoutMs), 'formatOptions.useInt64Timestamp': 'true', ...(job.location ? { location: job.location } : {}), ...more });
      return (await ask<BigqueryAnswer>(`${base}/queries/${job.jobId}?${q.toString()}`, { headers: await headers() }, 'BigQuery')).body;
    };
    while (!body.jobComplete) body = await page({});
    const fields = body.schema?.fields ?? [];
    const convert = (rows: BigqueryAnswer['rows']) => (rows ?? []).map((r) => r.f.map((c, i) => valueOf(c.v, fields[i]!)));
    const batches = async function* () {
      for (let now = body; ; now = await page({ pageToken: now.pageToken! })) {
        if (now.rows?.length) yield convert(now.rows);
        if (!now.pageToken) return;
      }
    };
    return { columns: fields.map((f): SourceColumn => ({ name: f.name, type: typeOf(f) })), batches: batches() };
  };

  const list = async <T>(path: string, key: string): Promise<T[]> => {
    const out: T[] = [];
    for (let pageToken = ''; ; ) {
      const { body } = await ask<Record<string, unknown>>(`${base}/${path}?maxResults=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: await headers() }, 'BigQuery');
      out.push(...((body[key] ?? []) as T[]));
      if (!body.nextPageToken) return out;
      pageToken = String(body.nextPageToken);
    }
  };

  return {
    partly: true,
    async tables() {
      const datasets = await list<{ datasetReference: { datasetId: string } }>('datasets', 'datasets');
      const all = await Promise.all(datasets.map((d) => list<{ tableReference: { datasetId: string; tableId: string }; type?: string }>(`datasets/${d.datasetReference.datasetId}/tables`, 'tables')));
      return all.flat().map((t): TableInfo => ({ schema: t.tableReference.datasetId, name: t.tableReference.tableId, kind: /VIEW/.test(t.type ?? '') ? 'view' : 'table', rows: null }));
    },
    async read(request: ReadRequest) {
      // Teks dibaca BigQuery menurut jenis kolomnya: DATE, DATETIME, atau TIMESTAMP.
      const sql = selectOf(request, (n) => `\`${n.replaceAll('`', '')}\``, (iso) => `'${iso}'`);
      const source = await run(request.limit === undefined ? sql : `SELECT * FROM (${sql}) LIMIT ${request.limit}`);
      return { columns: source.columns, batches: limited(source.batches, request.limit, () => undefined) };
    },
  };
}

// ------------------------------------------------------------------ Databricks

export interface DatabricksSettings {
  /** Mis. "adb-1234567890.7.azuredatabricks.net". */
  host: string;
  warehouse: string;
  catalog: string;
  schema?: string;
  token: string;
  address?: string;
}

interface DatabricksChunk {
  external_links?: Array<{ external_link: string; next_chunk_internal_link?: string }>;
  data_array?: Array<Array<string | null>>;
  next_chunk_internal_link?: string;
}
interface DatabricksAnswer {
  statement_id: string;
  status: { state: string; error?: { message?: string } };
  manifest?: { schema: { columns?: Array<{ name: string; type_name: string; type_scale?: number }> } };
  result?: DatabricksChunk;
}

export function databricks(s: DatabricksSettings): Database {
  const base = s.address ?? `https://${s.host}`;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${s.token}` };
  const typeOf = (name: string, scale = 0): SourceColumn['type'] => {
    if (/^(BYTE|SHORT|INT|LONG)$/.test(name)) return 'BIGINT';
    if (name === 'DECIMAL') return scale ? 'DOUBLE' : 'BIGINT';
    if (name === 'FLOAT' || name === 'DOUBLE') return 'DOUBLE';
    if (name === 'BOOLEAN' || name === 'DATE') return name;
    return name.startsWith('TIMESTAMP') ? 'TIMESTAMP' : 'VARCHAR';
  };

  const run = async (sql: string, limit?: number): Promise<Source> => {
    let { body } = await ask<DatabricksAnswer>(
      `${base}/api/2.0/sql/statements`,
      // Hasil besar diambil dari alamat unduhan sementara; hasil kecil langsung di jawabannya.
      { method: 'POST', headers, body: JSON.stringify({ warehouse_id: s.warehouse, statement: sql, catalog: s.catalog, schema: s.schema, wait_timeout: '30s', on_wait_timeout: 'CONTINUE', format: 'JSON_ARRAY', disposition: limit !== undefined && limit <= 1000 ? 'INLINE' : 'EXTERNAL_LINKS', ...(limit === undefined ? {} : { row_limit: limit }) }) },
      'Databricks',
    );
    for (let wait = 500; body.status.state === 'PENDING' || body.status.state === 'RUNNING'; wait = Math.min(wait * 1.5, 5000)) {
      await pause(wait);
      ({ body } = await ask<DatabricksAnswer>(`${base}/api/2.0/sql/statements/${body.statement_id}`, { headers }, 'Databricks'));
    }
    if (body.status.state !== 'SUCCEEDED') throw new Error(body.status.error?.message ?? `Databricks: ${body.status.state}`);
    const columns = (body.manifest?.schema.columns ?? []).map((c): SourceColumn => ({ name: c.name, type: typeOf(c.type_name, c.type_scale) }));
    const batches = async function* () {
      for (let chunk = body.result; chunk; ) {
        const link = chunk.external_links?.[0];
        // Alamat unduhan sudah berisi izinnya sendiri; kepala Authorization tidak boleh ikut dikirim.
        const rows = link ? (await ask<Array<Array<string | null>>>(link.external_link, {}, 'Databricks')).body : (chunk.data_array ?? []);
        for (let i = 0; i < rows.length; i += BATCH) yield rows.slice(i, i + BATCH) as SourceValue[][];
        const next: string | undefined = link?.next_chunk_internal_link ?? chunk.next_chunk_internal_link;
        chunk = next ? (await ask<DatabricksChunk>(`${base}${next}`, { headers }, 'Databricks')).body : undefined;
      }
    };
    return { columns, batches: batches() };
  };

  return {
    partly: true,
    async tables() {
      const out: TableInfo[] = [];
      const source = await run(`SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema <> 'information_schema' ORDER BY 1, 2`);
      for await (const rows of source.batches) for (const r of rows) out.push({ schema: String(r[0]), name: String(r[1]), kind: String(r[2]).includes('VIEW') ? 'view' : 'table', rows: null });
      return out;
    },
    async read(request: ReadRequest) {
      const source = await run(selectOf(request, (n) => `\`${n.replaceAll('`', '``')}\``), request.limit);
      return { columns: source.columns, batches: limited(source.batches, request.limit, () => undefined) };
    },
  };
}
