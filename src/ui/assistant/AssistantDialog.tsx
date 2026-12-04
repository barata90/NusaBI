import { useEffect, useRef, useState } from 'react';
import {
  applyAssistantPlan,
  askAssistant,
  assistantContext,
  assistantSamples,
  assistantStatus,
  describeProblem,
  savedProvider,
  saveProvider,
  type AssistantAvailability,
} from '../../app/assistant';
import { useUiStore } from '../../app/uiStore';
import type { AssistantPlan } from '../../assistant/check';
import { LIMITS, PROVIDER_SECRETS, type AssistantProvider } from '../../assistant/contract';
import type { AssistantOutcome, MeasurePreview } from '../../assistant/run';
import { columnRefText } from '../../engine/measure/compiler';
import { useLangStore, useLocale, useT, type MessageKey, type TFunction } from '../../i18n';
import { useModelStore } from '../../model/store';
import type { Measure } from '../../model/types';
import type { FieldRef, WellId } from '../../report/types';
import { formatValue } from '../../visuals/format';
import { Dialog } from '../common/Dialog';
import { Icon } from '../common/Icon';

/**
 * Dialog asisten bahasa alami (Sub-fase 3C): pilihan penyedia (bila server memasang lebih dari satu),
 * pertanyaan, ringkasan yang dikirim, usulan yang sudah diperiksa di browser beserta nilai totalnya, lalu
 * "Tambahkan ke laporan" (satu langkah undo).
 */
export function AssistantDialog() {
  const open = useUiStore((s) => s.assistantOpen);
  if (!open) return null;
  return <AssistantDialogBody />;
}

type Phase = 'idle' | 'asking' | 'done';

const providerName = (t: TFunction, provider: AssistantProvider | null | undefined): string =>
  provider ? t(`assistant.provider.${provider}`) : t('assistant.provider.none');

function AssistantDialogBody() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const close = () => useUiStore.getState().setAssistantOpen(false);
  const hasTables = useModelStore((s) => s.tables.length > 0);
  const [availability, setAvailability] = useState<AssistantAvailability | null>(null);
  const [provider, setProvider] = useState<AssistantProvider | null>(null);
  const [question, setQuestion] = useState('');
  const [includeSamples, setIncludeSamples] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [context, setContext] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [outcome, setOutcome] = useState<AssistantOutcome | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void assistantStatus(ctrl.signal).then((a) => {
      if (ctrl.signal.aborted) return;
      setAvailability(a);
      // Pilihan terakhir pengguna di browser ini didahulukan, selama penyedianya masih terpasang di server.
      setProvider(savedProvider(a.providers) ?? a.defaultProvider);
    });
    return () => {
      ctrl.abort();
      abortRef.current?.abort();
    };
  }, []);

  // Ringkasan yang akan dikirim dihitung saat pengguna membukanya (contoh nilai membutuhkan query).
  useEffect(() => {
    if (!showContext) return;
    let cancelled = false;
    setContext(null);
    void (includeSamples ? assistantSamples() : Promise.resolve(undefined))
      .then((samples) => !cancelled && setContext(assistantContext(samples)))
      .catch(() => !cancelled && setContext(assistantContext()));
    return () => {
      cancelled = true;
    };
  }, [showContext, includeSamples]);

  const status = availability?.status ?? 'checking';
  const ready = status === 'ready' && hasTables && provider !== null;
  const canAsk = ready && phase !== 'asking' && question.trim().length > 0;

  const ask = async () => {
    if (!canAsk) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase('asking');
    setOutcome(null);
    try {
      const samples = includeSamples ? await assistantSamples() : undefined;
      const result = await askAssistant(question, lang, provider!, samples, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setOutcome(result);
      setPhase('done');
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setOutcome({ kind: 'error', code: 'network', message: String(e) });
      setPhase('done');
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    setPhase('idle');
  };

  const plan = outcome?.kind === 'proposal' && outcome.proposal.status === 'ok' && !outcome.problems.length ? outcome.plan : null;
  const apply = () => {
    if (!plan || !applyAssistantPlan(plan)) return;
    useUiStore.getState().setView('report');
    close();
  };

  return (
    <Dialog
      title={t('assistant.title')}
      onClose={close}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            {t('common.close')}
          </button>
          <button type="button" className="btn btn-primary" onClick={apply} disabled={!plan} data-testid="assistant-apply">
            {t('assistant.apply')}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-[var(--text-secondary)]">{t('assistant.intro')}</p>
        {availability && availability.providers.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="label" htmlFor="assistant-provider">
              {t('assistant.provider')}
            </label>
            <select
              id="assistant-provider"
              className="input h-8"
              value={provider ?? ''}
              disabled={phase === 'asking'}
              onChange={(e) => {
                const next = e.target.value as AssistantProvider;
                setProvider(next);
                saveProvider(next);
              }}
              data-testid="assistant-provider"
            >
              {availability.providers.map((p) => (
                <option key={p} value={p}>
                  {providerName(t, p)}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="rounded-md bg-[var(--accent-soft)] p-2" data-testid="assistant-privacy">
          {t('assistant.privacy', { provider: providerName(t, provider) })}
          {provider && provider !== 'claude' && (
            <span className="mt-1 block" data-testid="assistant-provider-note">
              {t(`assistant.providerNote.${provider}`)}
            </span>
          )}
        </p>
        {status === 'checking' && <p className="text-[var(--text-muted)]">{t('assistant.checking')}</p>}
        {status === 'notConfigured' && (
          <p className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]" data-testid="assistant-status">
            {t('assistant.notConfigured')}
          </p>
        )}
        {status === 'unavailable' && (
          <p className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]" data-testid="assistant-status">
            {t('assistant.unavailable')}
          </p>
        )}
        {!hasTables && <p className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]">{t('assistant.noTables')}</p>}

        <div>
          <label className="label" htmlFor="assistant-question">
            {t('assistant.question')}
          </label>
          <textarea
            id="assistant-question"
            data-autofocus
            className="input mt-1 min-h-[4.5rem] w-full py-2"
            maxLength={LIMITS.question}
            placeholder={t('assistant.placeholder')}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void ask();
              }
            }}
            data-testid="assistant-question"
          />
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={includeSamples} onChange={(e) => setIncludeSamples(e.target.checked)} data-testid="assistant-samples" />
          <span>
            {t('assistant.samples')}
            <span className="block text-xs text-[var(--text-muted)]">{t('assistant.samplesHint')}</span>
          </span>
        </label>
        <details open={showContext} onToggle={(e) => setShowContext((e.target as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer text-[var(--accent-text)]">{t('assistant.showContext')}</summary>
          {showContext && (
            <div className="mt-1">
              {context === null ? (
                <p className="text-[var(--text-muted)]">…</p>
              ) : (
                <>
                  <p className="text-xs text-[var(--text-muted)]">{t('assistant.contextChars', { n: context.length })}</p>
                  <pre className="mt-1 max-h-56 overflow-auto rounded-md bg-[var(--hover)] p-2 text-xs whitespace-pre-wrap" data-testid="assistant-context">
                    {context}
                  </pre>
                </>
              )}
            </div>
          )}
        </details>
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={() => void ask()} disabled={!canAsk} data-testid="assistant-ask">
            <Icon name="vInsight" size={16} /> {t('assistant.ask')}
          </button>
          {phase === 'asking' && (
            <>
              <span className="text-[var(--text-muted)]" role="status">
                {t('assistant.asking')}
              </span>
              <button type="button" className="btn" onClick={cancel}>
                {t('assistant.cancel')}
              </button>
            </>
          )}
        </div>
        {outcome && <OutcomeView outcome={outcome} />}
      </div>
    </Dialog>
  );
}

function OutcomeView({ outcome }: { outcome: AssistantOutcome }) {
  const t = useT();
  const locale = useLocale();
  const n = (v: number) => new Intl.NumberFormat(locale).format(v);
  if (outcome.kind === 'error') {
    const secret = outcome.provider ? PROVIDER_SECRETS[outcome.provider] : Object.values(PROVIDER_SECRETS).join(' / ');
    return (
      <p className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]" role="alert" data-testid="assistant-error">
        {t(`assistant.error.${outcome.code}`, { message: outcome.message ?? '', provider: providerName(t, outcome.provider), secret }).trim()}
      </p>
    );
  }
  const { proposal, plan, problems, previews, usage } = outcome;
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-3" aria-live="polite" data-testid="assistant-result">
      {proposal.status === 'unclear' && (
        <div className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]" data-testid="assistant-clarification">
          <p className="font-medium">{t('assistant.unclear')}</p>
          <p>{proposal.clarification}</p>
        </div>
      )}
      {proposal.status === 'unsupported' && <p className="font-medium">{t('assistant.unsupported')}</p>}
      {proposal.explanation && <p data-testid="assistant-explanation">{proposal.explanation}</p>}
      {plan && <PlanView plan={plan} previews={previews} />}
      {problems.length > 0 && (
        <div className="rounded-md bg-[var(--danger-soft)] p-2" role="alert" data-testid="assistant-problems">
          <p className="font-medium text-[var(--danger)]">{t('assistant.problems')}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {problems.map((p, i) => (
              <li key={i}>{describeProblem(p, t)}</li>
            ))}
          </ul>
        </div>
      )}
      {outcome.rounds > 1 && !problems.length && <p className="text-xs text-[var(--text-muted)]" data-testid="assistant-repaired">{t('assistant.repaired')}</p>}
      <p className="text-xs text-[var(--text-muted)]" data-testid="assistant-usage">
        {t('assistant.usage', {
          input: n(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens),
          cached: n(usage.cacheReadTokens),
          output: n(usage.outputTokens),
          requests: outcome.rounds,
          model: outcome.model,
        })}
      </p>
    </section>
  );
}

function PreviewValue({ measure, preview }: { measure: Measure; preview: MeasurePreview | undefined }) {
  const t = useT();
  const locale = useLocale();
  if (!preview) return null;
  if (preview.error) return <span className="text-[var(--danger)]">{preview.error}</span>;
  const type = preview.type === 'text' ? 'text' : preview.type === 'date' ? 'date' : 'decimal';
  return (
    <strong className="text-base" data-testid="assistant-value">
      {formatValue(preview.value, type, locale, measure.format, t('visual.blank'))}
    </strong>
  );
}

function PlanView({ plan, previews }: { plan: AssistantPlan; previews: Record<string, MeasurePreview> }) {
  const t = useT();
  const measureName = (id: string) => plan.model.measures.find((m) => m.id === id)?.name ?? id;
  const tableName = (id: string) => plan.model.tables.find((x) => x.id === id)?.name ?? id;
  const fieldText = (ref: FieldRef) => {
    if (ref.kind === 'measure') return measureName(ref.measureId);
    const text = columnRefText(tableName(ref.tableId), ref.column);
    return ref.kind === 'column' && ref.datePart ? `${text} (${t(`datePart.${ref.datePart}` as MessageKey)})` : text;
  };
  const existing = plan.answerId && !plan.measures.some((m) => m.id === plan.answerId) ? plan.model.measures.find((m) => m.id === plan.answerId) : undefined;
  return (
    <div className="space-y-3">
      {plan.measures.length > 0 && (
        <div>
          <p className="font-medium">{t('assistant.newMeasures')}</p>
          <ul className="mt-1 space-y-2">
            {plan.measures.map((m) => (
              <li key={m.id} className="rounded-md bg-[var(--hover)] p-2" data-testid="assistant-measure">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{m.name}</span>
                  <PreviewValue measure={m} preview={previews[m.id]} />
                </div>
                <pre className="mt-1 overflow-auto text-xs whitespace-pre-wrap" data-testid="assistant-expression">
                  {m.expression}
                </pre>
                {m.description && <p className="mt-1 text-xs text-[var(--text-muted)]">{m.description}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {existing && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-[var(--hover)] p-2" data-testid="assistant-existing">
          <span>
            {t('assistant.existingMeasure')} <span className="font-medium">{existing.name}</span>
          </span>
          <PreviewValue measure={existing} preview={previews[existing.id]} />
        </div>
      )}
      {Object.keys(previews).length > 0 && <p className="text-xs text-[var(--text-muted)]">{t('assistant.valueNote')}</p>}
      {plan.visual && (
        <div data-testid="assistant-visual">
          <p className="font-medium">{t('assistant.visual', { type: t(`vt.${plan.visual.type}` as MessageKey), title: plan.visual.title })}</p>
          <ul className="mt-1 text-xs text-[var(--text-secondary)]">
            {(Object.entries(plan.visual.fields) as Array<[WellId, FieldRef[]]>).map(([well, refs]) => (
              <li key={well}>
                {t(`well.${well}` as MessageKey)}: {refs.map(fieldText).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
