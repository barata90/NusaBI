/**
 * Proyek dbt dari sebuah laporan NusaBI: data mentah, langkah transformasi sebagai model SQL, aturan kualitas sebagai
 * pemeriksaan, arti dari kamus data, nilai setiap measure, dan jadwal harian di GitHub Actions. Dengan begitu data
 * laporan dapat diperbarui dan diperiksa sendiri tanpa ada orang yang membuka NusaBI.
 */
import { MeasureCompiler } from '../engine/measure/compiler';
import type { QueryEngine } from '../engine/result';
import { quoteIdent, quoteString } from '../engine/sql';
import { dependencyOrder } from '../engine/transform/deps';
import { pipelineSource, rawTableName } from '../engine/transform/materialize';
import { resultSql, runPipeline } from '../engine/transform/pipeline';
import { ruleProblem, ruleSql } from '../govern/quality';
import { columnKey, tableKey, type CatalogEntry, type QualityRule } from '../govern/types';
import type { TFunction } from '../i18n';
import { QueryPlanner } from '../model/planner';
import { isGeneratedTable, type ColumnMeta, type ModelSnapshot, type TableMeta } from '../model/types';
import { csvText } from './csv';

export interface DbtTable {
  table: TableMeta;
  /** Data yang dibaca dari berkas; kosong untuk tabel turunan dan tabel tanggal. */
  raw: { sqlName: string; columns: ColumnMeta[]; csv: string } | null;
  /** Langkah transformasi sebagai satu SELECT; kosong bila tabel dipakai apa adanya. */
  sql: string | null;
}

export interface DbtInput {
  name: string;
  model: ModelSnapshot;
  /** Berurutan menurut ketergantungannya. */
  tables: DbtTable[];
  t: TFunction;
}

/** Data dan SQL setiap tabel, berurutan menurut ketergantungannya. `finished`: hanya tabel jadi, tanpa langkahnya. */
export async function dbtTables(engine: QueryEngine, model: ModelSnapshot, finished: boolean): Promise<DbtTable[]> {
  const read = async (sqlName: string, columns: ColumnMeta[]) => ({ sqlName, columns, csv: csvText(await engine.query(`SELECT ${columns.map((c) => quoteIdent(c.name)).join(', ')} FROM ${quoteIdent(sqlName)}`)) });
  const out: DbtTable[] = [];
  for (const id of dependencyOrder(model.tables).order) {
    const table = model.tables.find((x) => x.id === id)!;
    if (finished || !(isGeneratedTable(table) || table.rawSqlName)) {
      out.push({ table, raw: await read(table.sqlName, table.columns), sql: null });
      continue;
    }
    const source = await pipelineSource(engine, table, model.tables, true);
    const sql = resultSql(await runPipeline(table.steps ?? [], source, { query: engine.query, tables: model.tables, selfTableId: id }));
    out.push({ table, raw: isGeneratedTable(table) ? null : await read(rawTableName(table), source.columns), sql });
  }
  return out;
}

/** Tipe CSV DuckDB; bilangan bulat kecil dilebarkan agar berkas bulan depan tidak ditolak. */
export const CSV_TYPES: Record<string, string> = { TINYINT: 'BIGINT', SMALLINT: 'BIGINT', INTEGER: 'BIGINT' };

const yaml = (v: string | number | boolean) => (typeof v === 'string' ? JSON.stringify(v) : String(v));
const word = (s: string) => s.normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
/** Nama model dbt: huruf kecil, angka, dan garis bawah. */
export const modelName = (sqlName: string) => word(sqlName.replace(/^tbl_/, '')) || 'data';
/** Teks SQL yang kebetulan memuat tanda templat dbt tetap menjadi teks. */
const plain = (sql: string) => sql.replace(/\{[{%#]/g, (m) => `{{ '${m}' }}`);

/** SQL NusaBI dengan setiap tabel fisik diganti rujukan dbt, sehingga urutan pembuatannya diketahui dbt. */
function withRefs(sql: string, names: string[]): string {
  let out = plain(sql);
  for (const n of [...names].sort((a, b) => b.length - a.length)) out = out.replaceAll(quoteIdent(n), `{{ ref(${quoteString(modelName(n))}) }}`);
  return out;
}

const MACROS = `{# The rows that break a rule. With "allow", a small share of rows may break it. #}
{% macro rows_that_break(model, condition, allow) %}
with bad as (select * from {{ model }} where {{ condition }})
select * from bad
{%- if allow %}
where (select count(*) from bad) > {{ allow }} * (select count(*) from {{ model }})
{%- endif %}
{% endmacro %}

{% test filled(model, column_name, text=false, allow=0) %}
{{ rows_that_break(model, column_name ~ " is null" ~ (" or trim(" ~ column_name ~ ") = ''" if text else ""), allow) }}
{% endtest %}

{% test no_repeats(model, column_name, allow=0) %}
{{ rows_that_break(model, column_name ~ " in (select " ~ column_name ~ " from " ~ model ~ " group by 1 having count(*) > 1)", allow) }}
{% endtest %}

{% test only_these(model, column_name, values, allow=0) %}
{{ rows_that_break(model, column_name ~ " not in (" ~ values | join(", ") ~ ")", allow) }}
{% endtest %}

{% test found_in(model, column_name, to, field, allow=0) %}
{{ rows_that_break(model, column_name ~ " is not null and " ~ column_name ~ " not in (select " ~ field ~ " from " ~ to ~ " where " ~ field ~ " is not null)", allow) }}
{% endtest %}

{% test between(model, column_name, low=none, high=none, allow=0) %}
{%- set parts = [] -%}
{%- if low is not none %}{% do parts.append(column_name ~ " < " ~ low) %}{% endif -%}
{%- if high is not none %}{% do parts.append(column_name ~ " > " ~ high) %}{% endif -%}
{{ rows_that_break(model, parts | join(" or ") or "false", allow) }}
{% endtest %}

{% test looks_like(model, column_name, pattern, allow=0) %}
{{ rows_that_break(model, column_name ~ " is not null and not regexp_full_match(cast(" ~ column_name ~ " as varchar), '" ~ pattern | replace("'", "''") ~ "')", allow) }}
{% endtest %}

{% test not_in_the_future(model, column_name, allow=0) %}
{{ rows_that_break(model, "cast(" ~ column_name ~ " as date) > current_date", allow) }}
{% endtest %}

{% test recent(model, column_name, days) %}
select max(cast({{ column_name }} as date)) as newest from {{ model }}
having newest is null or newest < current_date - {{ days }}
{% endtest %}

{% test enough_rows(model, at_least) %}
select count(*) as found from {{ model }} having found < {{ at_least }}
{% endtest %}
`;

type Args = Record<string, string | number | boolean | Array<string | number | boolean>>;

const sqlValue = (v: unknown) => (typeof v === 'string' ? quoteString(v) : String(v));

/** Aturan NusaBI sebagai pemeriksaan dbt. Yang punya padanan bawaan dbt memakai bawaannya. */
function check(rule: QualityRule, table: TableMeta, model: ModelSnapshot): { test: string; args: Args } {
  const allow: Args = rule.allow ? { allow: rule.allow } : {};
  const text = table.columns.find((c) => c.name === rule.column)?.dataType === 'text';
  switch (rule.kind) {
    case 'notEmpty':
      return text || rule.allow ? { test: 'filled', args: { ...(text ? { text: true } : {}), ...allow } } : { test: 'not_null', args: {} };
    case 'unique':
      return rule.allow ? { test: 'no_repeats', args: allow } : { test: 'unique', args: {} };
    case 'oneOf': {
      const values = (rule.values ?? []).filter((v): v is string | number | boolean => v !== null);
      const words = values.every((v) => typeof v === 'string');
      if (rule.allow || (!words && values.some((v) => typeof v === 'string'))) return { test: 'only_these', args: { values: values.map(sqlValue), ...allow } };
      return { test: 'accepted_values', args: words ? { values: values.map((v) => String(v).replace(/'/g, "''")) } : { values, quote: false } };
    }
    case 'inTable': {
      const to = `ref('${modelName(model.tables.find((x) => x.id === rule.other!.tableId)!.sqlName)}')`;
      return { test: rule.allow ? 'found_in' : 'relationships', args: { to, field: quoteIdent(rule.other!.column), ...allow } };
    }
    case 'range':
      return { test: 'between', args: { ...(rule.min !== undefined ? { low: rule.min } : {}), ...(rule.max !== undefined ? { high: rule.max } : {}), ...allow } };
    case 'pattern':
      return { test: 'looks_like', args: { pattern: rule.pattern ?? '.*', ...allow } };
    case 'notFuture':
      return { test: 'not_in_the_future', args: allow };
    case 'fresh':
      return { test: 'recent', args: { days: rule.days ?? 30 } };
    default:
      return { test: 'enough_rows', args: { at_least: rule.min ?? 1 } };
  }
}

function testLines(rule: QualityRule, n: number, table: TableMeta, model: ModelSnapshot, indent: string): string[] {
  const { test, args } = check(rule, table, model);
  const list = Object.entries(args);
  const name = `rule_${String(n).padStart(2, '0')}_${modelName(table.sqlName)}${rule.column ? `_${word(rule.column)}` : ''}_${test}`;
  return [
    `${indent}- ${test}:`,
    `${indent}    name: ${name}`,
    ...(list.length ? [`${indent}    arguments:`, ...list.map(([k, v]) => `${indent}      ${k}: ${Array.isArray(v) ? `[${v.map(yaml).join(', ')}]` : yaml(v)}`)] : []),
    `${indent}    config:`,
    `${indent}      severity: ${rule.level === 'stop' ? 'error' : 'warn'}`,
  ];
}

function entryLines(e: CatalogEntry | undefined, indent: string): string[] {
  const meta = Object.entries({ owner: e?.owner, status: e?.status, sensitivity: e?.sensitivity }).filter((x): x is [string, string] => Boolean(x[1]));
  return [
    ...(e?.description ? [`${indent}description: ${yaml(e.description)}`] : []),
    ...(meta.length ? [`${indent}config:`, `${indent}  meta:`, ...meta.map(([k, v]) => `${indent}    ${k}: ${yaml(v)}`)] : []),
  ];
}

/** Setiap tabel model dikenal dengan nama aslinya, sehingga SQL dari mesin measure dipakai tanpa diubah. */
const tablesAsNamed = (model: ModelSnapshot) => `with ${model.tables.map((t) => `${quoteIdent(t.sqlName)} as (select * from {{ ref('${modelName(t.sqlName)}') }})`).join(',\n     ')}`;

export function dbtProject({ name, model, tables, t }: DbtInput): Record<string, string> {
  const project = word(name).replace(/^\d+_*/, '') || 'nusabi';
  const physical = tables.flatMap((x) => [x.table.sqlName, ...(x.raw ? [x.raw.sqlName] : [])]);
  const files: Record<string, string> = {};
  const skipped: string[] = [];

  for (const { table, raw, sql } of tables) {
    if (raw) {
      const columns = raw.columns.map((c) => `${quoteString(c.name)}: ${quoteString(CSV_TYPES[c.sqlType] ?? c.sqlType)}`).join(',\n    ');
      const own = raw.sqlName !== table.sqlName;
      files[`data/${modelName(raw.sqlName)}.csv`] = raw.csv;
      files[`models/${own ? 'raw/' : ''}${modelName(raw.sqlName)}.sql`] = `select * from read_csv(
  'data/${modelName(raw.sqlName)}.csv',
  header = true,
  allow_quoted_nulls = false,
  columns = {
    ${plain(columns)}
  }
)
`;
    }
    if (sql) files[`models/${modelName(table.sqlName)}.sql`] = `${withRefs(sql, physical)}\n`;
  }

  const rules = model.govern?.rules ?? [];
  const entries = model.govern?.entries ?? {};
  const yml = ['version: 2', '', 'models:'];
  let n = 0;
  for (const { table } of tables) {
    const own = rules.filter((r) => r.tableId === table.id && r.kind !== 'measure' && !ruleProblem(r, model));
    yml.push(`  - name: ${modelName(table.sqlName)}`, ...entryLines(entries[tableKey(table.id)], '    '));
    const whole = own.filter((r) => r.kind === 'rows');
    if (whole.length) yml.push('    data_tests:', ...whole.flatMap((r) => testLines(r, ++n, table, model, '      ')));
    yml.push('    columns:');
    for (const c of table.columns) {
      const mine = own.filter((r) => r.kind !== 'rows' && r.column === c.name);
      yml.push(`      - name: ${yaml(c.name)}`, '        quote: true', `        data_type: ${yaml(c.sqlType)}`, ...entryLines(entries[columnKey(table.id, c.name)], '        '));
      if (mine.length) yml.push('        data_tests:', ...mine.flatMap((r) => testLines(r, ++n, table, model, '          ')));
    }
  }

  // Aturan atas angka jadi: satu berkas per aturan.
  for (const r of rules.filter((x) => x.kind === 'measure' && !ruleProblem(x, model))) {
    const m = model.measures.find((x) => x.id === r.measureId)!;
    try {
      files[`tests/rule_${String(++n).padStart(2, '0')}_${word(m.name) || 'measure'}.sql`] = `{{ config(severity = '${r.level === 'stop' ? 'error' : 'warn'}') }}\n${tablesAsNamed(model)}\nselect * from (${plain(ruleSql(r, model, ''))}) as checked\nwhere bad > 0\n`;
    } catch {
      skipped.push(m.name);
    }
  }

  // Nilai setiap measure tanpa filter, supaya perubahannya dapat dipantau setiap hari.
  const compiler = new MeasureCompiler(model);
  const planner = new QueryPlanner(compiler.graph);
  const numbers: string[] = [];
  for (const m of model.measures) {
    try {
      const compiled = compiler.compileMeasure(m);
      if (compiled.type !== 'number') continue;
      numbers.push(`select ${numbers.length + 1} as position, ${quoteString(m.name)} as number, cast(x.v as double) as value from (${planner.plan({ keys: [], measures: [compiled], filters: [] }).sql}) as x(v)`);
    } catch {
      skipped.push(m.name);
    }
  }
  if (numbers.length) {
    files['models/numbers.sql'] = `${tablesAsNamed(model)}\n${numbers.map(plain).join('\nunion all\n')}\norder by position\n`;
    yml.push('  - name: numbers', `    description: ${yaml(t('dbt.numbers'))}`);
  }

  files['models/models.yml'] = `${yml.join('\n')}\n`;
  files['macros/rules.sql'] = MACROS;
  files['dbt_project.yml'] = `name: ${project}\nversion: '1.0.0'\nprofile: ${project}\nrequire-dbt-version: ['>=1.10.5', '<2.0.0']\nclean-targets: [target]\nmodels:\n  ${project}:\n    +materialized: table\n`;
  files['profiles.yml'] = `${project}:\n  target: local\n  outputs:\n    local:\n      type: duckdb\n      path: ${project}.duckdb\n      threads: 4\n`;
  files['requirements.txt'] = 'dbt-core>=1.10.5,<2\ndbt-duckdb>=1.10,<2\n';
  files['.gitignore'] = 'target/\nlogs/\n*.duckdb\n';
  files['.github/workflows/daily.yml'] = `name: Daily data check
on:
  schedule:
    - cron: '23 22 * * *' # ${t('dbt.cron')}
  push:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-python@v7
        with:
          python-version: '3.13'
      - run: pip install -r requirements.txt
      - run: dbt build --profiles-dir .
      - run: dbt docs generate --static --profiles-dir .
        if: always()
      - uses: actions/upload-artifact@v7
        if: always()
        with:
          name: documentation
          path: target/static_index.html
`;
  files['README.md'] = [
    `# ${name}`,
    '',
    t('dbt.readme.what', { tables: tables.length, rules: n, numbers: numbers.length }),
    '',
    `## ${t('dbt.readme.run')}`,
    '',
    '```',
    'pip install -r requirements.txt',
    'dbt build --profiles-dir .',
    'dbt docs generate --static --profiles-dir .',
    '```',
    '',
    t('dbt.readme.after'),
    '',
    `## ${t('dbt.readme.daily')}`,
    '',
    t('dbt.readme.schedule'),
    '',
    `## ${t('dbt.readme.cloud')}`,
    '',
    t('dbt.readme.dialect'),
    '',
    ...(skipped.length ? [t('dbt.readme.skipped'), '', ...[...new Set(skipped)].map((s) => `- ${s}`), ''] : []),
  ].join('\n');
  return files;
}
