import { useEffect, useRef, useState } from 'react';
import {
  answerApproval,
  assistantContext,
  assistantSamples,
  assistantStatus,
  resetConversation,
  savedProvider,
  saveProvider,
  sendAgentMessage,
  startConversation,
  stopAgent,
  undoAgentTurn,
  useAgentStore,
  type AgentEntry,
  type AssistantAvailability,
} from '../../app/assistant';
import { topHistoryGroup, useHistoryStore } from '../../app/history';
import { useUiStore } from '../../app/uiStore';
import { LIMITS, PROVIDER_SECRETS, type AssistantProvider } from '../../assistant/contract';
import type { ToolPreview } from '../../assistant/tools';
import { useLocale, useT, type TFunction } from '../../i18n';
import { useModelStore } from '../../model/store';
import { formatValue } from '../../visuals/format';
import { Icon } from '../common/Icon';

/**
 * Panel asisten agentik (Sub-fase 3E). Panel berada di samping kanvas (bukan dialog modal), sehingga
 * perubahan yang dibuat agen langsung terlihat. Penyedia dan izin dipilih sebelum percakapan dimulai
 * dan tetap selama percakapan itu; setiap pemanggilan alat tampil di log aksi.
 */

const providerName = (t: TFunction, provider: AssistantProvider | null | undefined): string =>
  provider ? t(`assistant.provider.${provider}`) : t('assistant.provider.none');

export function AssistantPanel() {
  const t = useT();
  const close = () => useUiStore.getState().setAssistantOpen(false);
  const hasTables = useModelStore((s) => s.tables.length > 0);
  const conversation = useAgentStore((s) => s.conversation);
  const entries = useAgentStore((s) => s.entries);
  const running = useAgentStore((s) => s.running);
  const usage = useAgentStore((s) => s.usage);
  const turnGroup = useAgentStore((s) => s.turnGroup);
  const topGroup = useHistoryStore((s) => s.past[s.past.length - 1]?.group ?? null);
  const [availability, setAvailability] = useState<AssistantAvailability | null>(null);
  const [provider, setProvider] = useState<AssistantProvider | null>(null);
  const [includeSamples, setIncludeSamples] = useState(false);
  const [aggregates, setAggregates] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [context, setContext] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const logRef = useRef<HTMLDivElement | null>(null);
  const locale = useLocale();

  useEffect(() => {
    const ctrl = new AbortController();
    void assistantStatus(ctrl.signal).then((a) => {
      if (ctrl.signal.aborted) return;
      setAvailability(a);
      // Pilihan terakhir pengguna di browser ini didahulukan, selama penyedianya masih terpasang di server.
      setProvider(savedProvider(a.providers) ?? a.defaultProvider);
    });
    return () => ctrl.abort();
  }, []);

  // Ringkasan yang akan dikirim dihitung saat pengguna membukanya (contoh nilai membutuhkan query).
  useEffect(() => {
    if (!showContext || conversation) return;
    let cancelled = false;
    setContext(null);
    void (includeSamples ? assistantSamples() : Promise.resolve(undefined))
      .then((samples) => !cancelled && setContext(assistantContext(samples)))
      .catch(() => !cancelled && setContext(assistantContext()));
    return () => {
      cancelled = true;
    };
  }, [showContext, includeSamples, conversation]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length, running]);

  const status = availability?.status ?? 'checking';
  const activeProvider = conversation?.provider ?? provider;
  const ready = status === 'ready' && hasTables && activeProvider !== null;
  const canSend = ready && !running && message.trim().length > 0;
  const canUndoTurn = !running && turnGroup !== null && topGroup === turnGroup && topHistoryGroup() === turnGroup;

  const submit = async () => {
    if (!canSend) return;
    const text = message;
    if (!conversation && !(await startConversation(provider!, { aggregates }, includeSamples))) return;
    setMessage('');
    await sendAgentMessage(text);
  };

  return (
    <aside
      aria-label={t('agent.title')}
      className="flex h-full w-[400px] max-w-[45vw] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)] text-sm"
      data-testid="agent-panel"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <Icon name="vInsight" size={18} className="text-[var(--accent-text)]" />
        <h2 className="flex-1 text-base font-semibold">{t('agent.title')}</h2>
        <button type="button" className="btn h-7 px-2" onClick={() => resetConversation()} disabled={running || !conversation} data-testid="assistant-new">
          {t('agent.new')}
        </button>
        <button type="button" className="btn h-7 px-2" onClick={close} aria-label={t('common.close')}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div ref={logRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2" aria-live="polite" data-testid="assistant-log">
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
        {!conversation && (
          <div className="space-y-2" data-testid="assistant-setup">
            <p className="text-[var(--text-secondary)]">{t('agent.intro')}</p>
            {availability && availability.providers.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="label" htmlFor="assistant-provider">
                  {t('assistant.provider')}
                </label>
                <select
                  id="assistant-provider"
                  className="input h-8"
                  value={provider ?? ''}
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
              {t('agent.privacy', { provider: providerName(t, provider) })}
              {provider && provider !== 'anthropic' && (
                <span className="mt-1 block" data-testid="assistant-provider-note">
                  {t(`assistant.providerNote.${provider}`)}
                </span>
              )}
            </p>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={includeSamples} onChange={(e) => setIncludeSamples(e.target.checked)} data-testid="assistant-samples" />
              <span>
                {t('assistant.samples')}
                <span className="block text-xs text-[var(--text-muted)]">{t('assistant.samplesHint')}</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={aggregates} onChange={(e) => setAggregates(e.target.checked)} data-testid="assistant-aggregates" />
              <span>
                {t('agent.aggregates')}
                <span className="block text-xs text-[var(--text-muted)]">{t('agent.aggregatesHint')}</span>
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
          </div>
        )}
        {conversation && (
          <p className="text-xs text-[var(--text-muted)]" data-testid="assistant-session">
            {t('agent.session', { provider: providerName(t, conversation.provider) })} {conversation.permissions.aggregates ? t('agent.session.aggregates') : t('agent.session.noAggregates')}
          </p>
        )}
        {entries.map((entry) => (
          <EntryView key={entry.id} entry={entry} locale={locale} />
        ))}
        {running && (
          <p className="text-[var(--text-muted)]" role="status" data-testid="assistant-running">
            {t('agent.running')}
          </p>
        )}
      </div>

      <div className="space-y-2 border-t border-[var(--border)] px-3 py-2">
        <label className="sr-only" htmlFor="assistant-input">
          {t('agent.inputLabel')}
        </label>
        <textarea
          id="assistant-input"
          className="input min-h-[4.5rem] w-full py-2"
          maxLength={LIMITS.message}
          placeholder={t('agent.placeholder')}
          value={message}
          disabled={!ready}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void submit();
            }
          }}
          data-testid="assistant-input"
        />
        <div className="flex flex-wrap items-center gap-2">
          {running ? (
            <button type="button" className="btn" onClick={stopAgent} data-testid="assistant-stop">
              {t('agent.stop')}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={!canSend} data-testid="assistant-send">
              {t('agent.send')}
            </button>
          )}
          <button type="button" className="btn" onClick={() => void undoAgentTurn()} disabled={!canUndoTurn} data-testid="assistant-undo-turn">
            <Icon name="undo" size={14} /> {t('agent.undoTurn')}
          </button>
        </div>
        {usage.requests > 0 && (
          <p className="text-xs text-[var(--text-muted)]" data-testid="assistant-usage">
            {t('agent.usage', {
              input: new Intl.NumberFormat(locale).format(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens),
              cached: new Intl.NumberFormat(locale).format(usage.cacheReadTokens),
              output: new Intl.NumberFormat(locale).format(usage.outputTokens),
              requests: usage.requests,
              // Nama penyedia sudah tampil di atas percakapan, jadi awalan mereknya tidak diulang.
              model: conversation?.provider === 'anthropic' ? usage.model.slice(usage.model.indexOf('-') + 1) : usage.model,
            })}
          </p>
        )}
      </div>
    </aside>
  );
}

function PreviewValue({ preview, locale }: { preview: ToolPreview; locale: string }) {
  const t = useT();
  const type = preview.type === 'text' ? 'text' : preview.type === 'date' ? 'date' : 'decimal';
  return (
    <strong className="ml-auto text-sm" data-testid="agent-value">
      {formatValue(preview.value, type, locale, preview.format, t('visual.blank'))}
    </strong>
  );
}

function EntryView({ entry, locale }: { entry: AgentEntry; locale: string }) {
  const t = useT();
  switch (entry.kind) {
    case 'user':
      return (
        <p className="ml-6 rounded-lg bg-[var(--selected)] px-3 py-2 whitespace-pre-wrap" data-testid="agent-user">
          {entry.text}
        </p>
      );
    case 'reply':
      return (
        <div className="space-y-1">
          {entry.updates.map((u, i) => (
            <p key={i} className="text-xs text-[var(--text-muted)] italic" data-testid="agent-update">
              {u}
            </p>
          ))}
          {entry.text && (
            <p className="mr-6 rounded-lg bg-[var(--hover)] px-3 py-2 whitespace-pre-wrap" data-testid="agent-reply">
              {entry.text}
            </p>
          )}
        </div>
      );
    case 'action': {
      const { outcome } = entry;
      return (
        <div className="rounded-md border border-[var(--border)] px-2 py-1.5" data-testid="agent-action" data-tool={entry.tool} data-ok={outcome.ok ? 'true' : 'false'}>
          <div className="flex items-center gap-1.5">
            <Icon name={outcome.ok ? 'check' : 'alert'} size={14} className={outcome.ok ? 'text-[var(--accent-text)]' : 'text-[var(--danger)]'} />
            <span className={entry.write ? 'font-medium' : 'text-[var(--text-secondary)]'}>{outcome.summary}</span>
            {outcome.preview && <PreviewValue preview={outcome.preview} locale={locale} />}
          </div>
          {!outcome.ok && <p className="mt-1 text-xs whitespace-pre-wrap text-[var(--danger)]">{outcome.content}</p>}
          {outcome.table && (
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-[var(--accent-text)]">{t('agent.showTable', { rows: outcome.table.rows.length })}</summary>
              <div className="mt-1 max-h-48 overflow-auto">
                <table className="text-xs" data-testid="agent-table">
                  <thead>
                    <tr>
                      {outcome.table.columns.map((c, i) => (
                        <th key={i} className="px-1 text-left font-medium">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {outcome.table.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((v, j) => (
                          <td key={j} className="px-1 tabular-nums">
                            {v === null ? t('visual.blank') : typeof v === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v) : String(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      );
    }
    case 'approval':
      return (
        <div className="rounded-md border border-[var(--warning-text)] bg-[var(--warning-soft)] p-2" data-testid="agent-approval" data-state={entry.state}>
          <p className="text-[var(--warning-text)]">{entry.request}</p>
          {entry.state === 'pending' ? (
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn btn-primary h-7" onClick={() => answerApproval(entry.id, true)} data-testid="agent-approve">
                {t('agent.approve')}
              </button>
              <button type="button" className="btn h-7" onClick={() => answerApproval(entry.id, false)} data-testid="agent-decline">
                {t('agent.decline')}
              </button>
            </div>
          ) : (
            <p className="mt-1 text-xs text-[var(--text-muted)]">{entry.state === 'approved' ? t('agent.approved') : t('agent.declined')}</p>
          )}
        </div>
      );
    case 'error': {
      const secret = entry.provider ? PROVIDER_SECRETS[entry.provider] : Object.values(PROVIDER_SECRETS).join(' / ');
      return (
        <p className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]" role="alert" data-testid="assistant-error">
          {t(`assistant.error.${entry.code}`, { message: entry.message ?? '', provider: providerName(t, entry.provider), secret }).trim()}
        </p>
      );
    }
    case 'notice':
      return (
        <p className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]" data-testid="agent-notice">
          {t(`agent.notice.${entry.notice}`)}
        </p>
      );
  }
}
