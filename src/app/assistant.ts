import type { AssistantPlan, Problem } from '../assistant/check';
import { buildModelContext, type SampleValues } from '../assistant/context';
import {
  ASSISTANT_ERROR_CODES,
  ASSISTANT_PATH,
  isAssistantProvider,
  parseProposal,
  type AssistantLang,
  type AssistantProvider,
  type AssistantRequest,
  type AssistantResponse,
} from '../assistant/contract';
import { collectSamples, runAssistant, type AssistantOutcome } from '../assistant/run';
import { t, type MessageKey, type TFunction } from '../i18n';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import { useReportStore } from '../report/store';
import { describeError, describeMeasureError } from '../ui/errors';
import { runQuery } from './services';
import { toast } from './uiStore';

/**
 * Aksi aplikasi untuk asisten bahasa alami (Sub-fase 3C). Permintaan dikirim ke /api/asisten di origin
 * yang sama (Pages Function), sehingga CSP `connect-src 'self'` tidak berubah dan kunci API tidak pernah
 * ada di browser, apa pun penyedia yang dipilih. Usulan yang diterapkan menjadi satu langkah undo.
 */

export type AssistantStatus = 'ready' | 'notConfigured' | 'unavailable';

export interface AssistantAvailability {
  status: AssistantStatus;
  /** Penyedia yang kuncinya terpasang di server, dalam urutan server. */
  providers: AssistantProvider[];
  /** Penyedia utama server (dipakai bila pengguna belum pernah memilih). */
  defaultProvider: AssistantProvider | null;
}

/** Memeriksa ketersediaan asisten tanpa memanggil model. Hosting statis tanpa Functions: `unavailable`. */
export async function assistantStatus(signal?: AbortSignal): Promise<AssistantAvailability> {
  const none = (status: AssistantStatus): AssistantAvailability => ({ status, providers: [], defaultProvider: null });
  try {
    const res = await fetch(ASSISTANT_PATH, { method: 'GET', headers: { Accept: 'application/json' }, signal });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return none('unavailable');
    const body = (await res.json()) as { configured?: unknown; providers?: unknown; default?: unknown };
    if (body.configured !== true) return none('notConfigured');
    const providers = Array.isArray(body.providers) ? body.providers.filter(isAssistantProvider) : [];
    if (!providers.length) return none('notConfigured');
    const defaultProvider = isAssistantProvider(body.default) && providers.includes(body.default) ? body.default : providers[0]!;
    return { status: 'ready', providers, defaultProvider };
  } catch {
    return none('unavailable');
  }
}

const PROVIDER_KEY = 'nusabi.assistantProvider';

/** Penyedia yang terakhir dipilih pengguna di browser ini, bila masih tersedia di server. */
export function savedProvider(available: AssistantProvider[]): AssistantProvider | null {
  try {
    const saved = localStorage.getItem(PROVIDER_KEY);
    return isAssistantProvider(saved) && available.includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveProvider(provider: AssistantProvider): void {
  try {
    localStorage.setItem(PROVIDER_KEY, provider);
  } catch {
    // localStorage tidak tersedia (mode privat); pilihan hanya berlaku selama dialog terbuka.
  }
}

async function send(req: AssistantRequest, signal?: AbortSignal): Promise<AssistantResponse> {
  const res = await fetch(ASSISTANT_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(req),
    signal,
  });
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) return { ok: false, code: 'unavailable' };
  const body = (await res.json()) as Record<string, unknown>;
  const provider = isAssistantProvider(body.provider) ? body.provider : req.provider;
  if (body.ok === true) {
    const proposal = parseProposal(body.proposal);
    if (!proposal || !provider) return { ok: false, code: 'invalidOutput', provider };
    return { ok: true, proposal, provider, model: String(body.model ?? ''), usage: body.usage as Extract<AssistantResponse, { ok: true }>['usage'] };
  }
  const code = ASSISTANT_ERROR_CODES.find((c) => c === body.code) ?? 'upstream';
  return { ok: false, code, ...(typeof body.message === 'string' ? { message: body.message } : {}), ...(provider ? { provider } : {}) };
}

/** Teks masalah pemeriksaan untuk pengguna (dan untuk putaran perbaikan asisten). */
export function describeProblem(p: Problem, tr: TFunction = t): string {
  if (p.code === 'measureError' && p.error) return tr('assistant.problem.measureError', { name: String(p.params.name), message: describeMeasureError(p.error, tr) });
  if (p.code === 'literalNotFound' && p.params.found) return tr('assistant.problem.literalElsewhere', p.params);
  if (p.code === 'visualRequired') return tr('assistant.problem.visualRequired', { visual: tr(`vt.${String(p.params.visual)}` as MessageKey), well: tr(`well.${String(p.params.well)}` as MessageKey) });
  return tr(`assistant.problem.${p.code}`, p.params);
}

/** Contoh nilai kolom teks (hanya atas izin pengguna). */
export function assistantSamples(): Promise<SampleValues> {
  return collectSamples(modelSnapshot(), runQuery);
}

/** Teks ringkasan model yang akan dikirim, untuk ditampilkan kepada pengguna sebelum bertanya. */
export function assistantContext(samples?: SampleValues): string {
  return buildModelContext(modelSnapshot(), samples);
}

export function askAssistant(
  question: string,
  lang: AssistantLang,
  provider: AssistantProvider,
  samples: SampleValues | undefined,
  signal?: AbortSignal,
): Promise<AssistantOutcome> {
  return runAssistant(
    { question, lang, model: modelSnapshot(), samples, provider },
    {
      send: (req) => send(req, signal),
      query: runQuery,
      describe: (p) => describeProblem(p),
      describeError: (e) => describeError(e, t),
      newId,
    },
  );
}

/**
 * Menambahkan measure baru dan visual usulan ke halaman aktif. Kedua store diubah dalam satu giliran,
 * sehingga riwayat mencatatnya sebagai satu langkah undo.
 */
export function applyAssistantPlan(plan: AssistantPlan): boolean {
  const model = useModelStore.getState();
  const taken = new Set(model.measures.map((m) => m.name.toLowerCase()));
  if (plan.measures.some((m) => taken.has(m.name.toLowerCase()))) {
    toast('error', t('assistant.applyConflict'));
    return false;
  }
  for (const m of plan.measures) model.upsertMeasure(m);
  const report = useReportStore.getState();
  if (plan.visual) {
    const id = report.addVisual(plan.visual.type);
    report.updateVisual(id, { title: plan.visual.title || undefined, fields: plan.visual.fields });
  }
  toast('success', t('assistant.applied', { measures: plan.measures.length, visuals: plan.visual ? 1 : 0 }));
  return true;
}
