import { columnRefText } from '../engine/measure/compiler';
import type { QueryResult } from '../engine/result';
import { quoteIdent, quoteString } from '../engine/sql';
import type { Scalar } from '../model/filters';
import type { ModelSnapshot } from '../model/types';
import { VisualQueryBuilder } from '../visuals/query';
import { checkProposal, literalUses, type AssistantPlan, type Problem } from './check';
import { buildModelContext, SAMPLE_LIMIT, SAMPLE_MAX_DISTINCT, sampleCandidates, sampleKey, type SampleValues } from './context';
import {
  CONTRACT_VERSION,
  LIMITS,
  type AssistantErrorCode,
  type AssistantLang,
  type AssistantProvider,
  type AssistantRequest,
  type AssistantResponse,
  type AssistantUsage,
  type Proposal,
} from './contract';

/**
 * Alur asisten (Sub-fase 3C): kirim pertanyaan dan ringkasan model, periksa usulan di browser
 * (kompilasi measure, field visual, literal teks terhadap data), lalu satu putaran perbaikan bila ada
 * masalah, dan terakhir hitung pratinjau nilai measure. Bergantung pada `send` dan `query` sehingga
 * dapat diuji dengan transport tiruan dan DuckDB Node.
 */

export interface AssistantDeps {
  send(req: AssistantRequest): Promise<AssistantResponse>;
  query(sql: string): Promise<QueryResult>;
  /** Teks masalah untuk pengguna dan untuk putaran perbaikan. */
  describe(problem: Problem): string;
  newId(prefix: string): string;
}

export interface MeasurePreview {
  value: Scalar;
  type: string;
  error?: string;
}

export type AssistantOutcome =
  | {
      kind: 'proposal';
      proposal: Proposal;
      plan: AssistantPlan | null;
      problems: Problem[];
      previews: Record<string, MeasurePreview>;
      usage: AssistantUsage;
      /** Penyedia yang menjawab putaran terakhir. */
      provider: AssistantProvider;
      model: string;
      /** Jumlah permintaan ke server (1, atau 2 bila ada putaran perbaikan). */
      rounds: number;
    }
  | { kind: 'error'; code: AssistantErrorCode | 'contextTooLarge' | 'network'; message?: string; provider?: AssistantProvider };

/** Putaran perbaikan maksimum setelah permintaan pertama. */
export const REPAIR_ROUNDS = 1;
/** Batas kolom teks yang diperiksa saat mencari literal yang tidak ditemukan. */
const LITERAL_SEARCH_COLUMNS = 80;

const addUsage = (a: AssistantUsage, b: AssistantUsage): AssistantUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
});

/**
 * Contoh nilai kolom teks berkardinalitas rendah (hanya dipanggil atas izin pengguna). Kolom dengan
 * lebih dari SAMPLE_MAX_DISTINCT nilai unik dilewati; yang lain menyumbang nilai paling sering.
 */
export async function collectSamples(model: ModelSnapshot, query: (sql: string) => Promise<QueryResult>): Promise<SampleValues> {
  const out: SampleValues = {};
  for (const { table, column } of sampleCandidates(model)) {
    const col = quoteIdent(column);
    const res = await query(
      `SELECT v FROM (SELECT ${col} AS v, count(*) AS n FROM ${quoteIdent(table.sqlName)} WHERE ${col} IS NOT NULL GROUP BY 1) ORDER BY n DESC, v LIMIT ${SAMPLE_MAX_DISTINCT + 1}`,
    );
    if (res.rows.length === 0 || res.rows.length > SAMPLE_MAX_DISTINCT) continue;
    out[sampleKey(table, column)] = res.rows.slice(0, SAMPLE_LIMIT).map((r) => String(r[0]));
  }
  return out;
}

/**
 * Literal teks yang tidak ada di kolomnya. Bila nilai yang sama (tanpa membedakan huruf besar/kecil)
 * ada di kolom teks lain, kolom dan ejaannya disebut, sehingga putaran perbaikan dapat memilih kolom
 * yang benar tanpa mengirim isi data selain nilai yang ditulis pengguna sendiri.
 */
export async function checkLiterals(plan: AssistantPlan, query: (sql: string) => Promise<QueryResult>): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const use of literalUses(plan)) {
    const table = quoteIdent(use.table.sqlName);
    const col = quoteIdent(use.column);
    const exact = await query(`SELECT count(*) FROM ${table} WHERE ${col} = ${quoteString(use.value)}`);
    if (Number(exact.rows[0]?.[0] ?? 0) > 0) continue;
    const ref = columnRefText(use.table.name, use.column);
    const params: Record<string, string> = { value: use.value, column: ref };
    const candidates = [
      { table: use.table, column: use.column },
      ...plan.model.tables.flatMap((t) => t.columns.filter((c) => c.dataType === 'text' && !(t.id === use.table.id && c.name === use.column)).map((c) => ({ table: t, column: c.name }))),
    ].slice(0, LITERAL_SEARCH_COLUMNS);
    for (const cand of candidates) {
      const c = quoteIdent(cand.column);
      const res = await query(`SELECT ${c} FROM ${quoteIdent(cand.table.sqlName)} WHERE lower(${c}) = lower(${quoteString(use.value)}) LIMIT 1`);
      if (!res.rows.length) continue;
      params.found = columnRefText(cand.table.name, cand.column);
      params.spelled = String(res.rows[0]![0]);
      break;
    }
    problems.push({ code: 'literalNotFound', params });
  }
  return problems;
}

/** Nilai total (tanpa filter laporan) measure baru dan measure jawaban. */
export async function computePreviews(plan: AssistantPlan, query: (sql: string) => Promise<QueryResult>, describeError: (e: unknown) => string): Promise<Record<string, MeasurePreview>> {
  const builder = new VisualQueryBuilder(plan.model);
  const ids = [...plan.measures.map((m) => m.id), ...(plan.answerId ? [plan.answerId] : [])];
  const out: Record<string, MeasurePreview> = {};
  for (const id of new Set(ids)) {
    try {
      const field = builder.resolve({ kind: 'measure', measureId: id });
      const compiled = builder.compile(field);
      const res = await query(builder.plan([], [compiled], []).sql);
      out[id] = { value: res.rows[0]?.[0] ?? null, type: compiled.type };
    } catch (e) {
      out[id] = { value: null, type: 'any', error: describeError(e) };
    }
  }
  return out;
}

async function checkAll(proposal: Proposal, model: ModelSnapshot, deps: AssistantDeps): Promise<{ plan: AssistantPlan | null; problems: Problem[] }> {
  const { plan, problems } = checkProposal(proposal, model, deps.newId);
  // Literal hanya diperiksa bila semua measure lolos kompilasi (nama kolom sudah pasti benar).
  if (plan && !problems.some((p) => p.code === 'measureError')) problems.push(...(await checkLiterals(plan, deps.query)));
  return { plan, problems };
}

export async function runAssistant(
  input: { question: string; lang: AssistantLang; model: ModelSnapshot; samples?: SampleValues; provider?: AssistantProvider },
  deps: AssistantDeps & { describeError(e: unknown): string },
): Promise<AssistantOutcome> {
  const { provider: requested } = input;
  const context = buildModelContext(input.model, input.samples);
  if (context.length > LIMITS.context) return { kind: 'error', code: 'contextTooLarge', provider: requested };
  const base: AssistantRequest = {
    version: CONTRACT_VERSION,
    lang: input.lang,
    ...(requested ? { provider: requested } : {}),
    question: input.question.trim().slice(0, LIMITS.question),
    context,
  };
  let res: AssistantResponse;
  try {
    res = await deps.send(base);
  } catch (e) {
    return { kind: 'error', code: 'network', message: deps.describeError(e), provider: requested };
  }
  if (!res.ok) return { kind: 'error', code: res.code, message: res.message, provider: res.provider ?? requested };
  let { proposal, usage, provider } = res;
  let model = res.model;
  let rounds = 1;
  let { plan, problems } = await checkAll(proposal, input.model, deps);
  while (problems.length && rounds <= REPAIR_ROUNDS) {
    let retry: AssistantResponse;
    try {
      retry = await deps.send({ ...base, previous: { proposal, problems: problems.map(deps.describe) } });
    } catch {
      break;
    }
    rounds++;
    // Putaran perbaikan yang gagal di server tidak membatalkan usulan pertama: masalahnya tetap ditampilkan.
    if (!retry.ok) break;
    proposal = retry.proposal;
    usage = addUsage(usage, retry.usage);
    provider = retry.provider;
    model = retry.model;
    ({ plan, problems } = await checkAll(proposal, input.model, deps));
  }
  const previews = plan && !problems.some((p) => p.code === 'measureError') ? await computePreviews(plan, deps.query, deps.describeError) : {};
  return { kind: 'proposal', proposal, plan, problems, previews, usage, provider, model, rounds };
}
