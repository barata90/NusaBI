import { useEffect, useRef, useState } from 'react';
import {
  answerApproval,
  assistantContext,
  assistantSamples,
  assistantStatus,
  resetConversation,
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
import { useAssistantKeys } from '../../app/assistantKeys';
import { LIMITS, PROVIDER_SECRETS } from '../../assistant/contract';
import type { ToolPreview } from '../../assistant/tools';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { formatValue } from '../../visuals/format';
import { clearTalk, useTalkStore } from '../../app/talk';
import { Icon } from '../common/Icon';
import { BuiltInChat } from './BuiltInChat';
import { savedEngine, saveEngine, type Engine } from './engine';
import { engineAvailable, EngineSelect, needsOwnKey, OwnKeyField, providerName } from './EnginePicker';

/**
 * Panel asisten agentik (Sub-fase 3E). Panel berada di samping kanvas (bukan dialog modal), sehingga
 * perubahan yang dibuat agen langsung terlihat. Penyedia dan izin dipilih sebelum percakapan dimulai
 * dan tetap selama percakapan itu; setiap pemanggilan alat tampil di log aksi.
 */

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
  // Mesin bawaan selalu ada, jadi ia pilihan pertama sampai pengguna memilih yang lain.
  const [engine, setEngine] = useState<Engine>(() => savedEngine() ?? 'builtin');
  const provider = engine === 'builtin' ? null : engine;
  const talked = useTalkStore((s) => s.entries.length > 0);
  const [includeSamples, setIncludeSamples] = useState(false);
  const [aggregates, setAggregates] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [context, setContext] = useState<string | null>(null);
  // Kalimat yang ditulis di Beranda sudah ada di kotaknya; pengguna tinggal memeriksa izinnya lalu mengirim.
  const [message, setMessage] = useState(() => useUiStore.getState().assistantDraft);
  useEffect(() => useUiStore.setState({ assistantDraft: '' }), []);
  const ownKeys = useAssistantKeys((s) => s.keys);
  const logRef = useRef<HTMLDivElement | null>(null);
  const locale = useLocale();

  useEffect(() => {
    const ctrl = new AbortController();
    void assistantStatus(ctrl.signal).then((a) => {
      if (ctrl.signal.aborted) return;
      setAvailability(a);
      // Penyedia yang dulu dipilih mungkin sudah tidak terpasang di server ini.
      setEngine((e) => (engineAvailable(a, e) ? e : (a.defaultProvider ?? 'builtin')));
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
  const builtin = engine === 'builtin' && !conversation;
  const activeProvider = conversation?.provider ?? provider;
  const own = needsOwnKey(availability, activeProvider);
  const ready = hasTables && activeProvider !== null && (own ? !!ownKeys[activeProvider] : status === 'ready');
  const canSend = ready && !running && message.trim().length > 0;
  const canUndoTurn = !running && turnGroup !== null && topGroup === turnGroup && topHistoryGroup() === turnGroup;

  const submit = async () => {
    if (!canSend) return;
    const text = message;
    if (!conversation && !(await startConversation(provider!, { aggregates }, includeSamples, own))) return;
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
        <button type="button" className="btn h-7 px-2" onClick={() => (builtin ? clearTalk() : resetConversation())} disabled={running || !(builtin ? talked : conversation)} data-testid="assistant-new">
          {t('agent.new')}
        </button>
        <button type="button" className="btn h-7 px-2" onClick={close} aria-label={t('common.close')}>
          <Icon name="x" size={16} />
        </button>
      </div>

      {!conversation && (
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <label className="shrink-0 text-[13px] text-[var(--text-secondary)]" htmlFor="assistant-provider">
            {t('talk.engine')}
          </label>
          <EngineSelect
            id="assistant-provider"
            className="flex-1"
            value={engine}
            availability={availability}
            onChange={(next) => {
              setEngine(next);
              saveEngine(next);
            }}
          />
        </div>
      )}

      {builtin ? (
        <BuiltInChat />
      ) : (
        <>
      <div ref={logRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2" aria-live="polite" data-testid="assistant-log">
        {status === 'checking' && <p className="text-[var(--text-muted)]">{t('assistant.checking')}</p>}
        {status === 'notConfigured' && !own && (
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
            {own && <OwnKeyField key={provider} provider={activeProvider} />}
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
        </>
      )}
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
      const key =
        entry.own && entry.code === 'serverAuth' ? 'ownKey' : entry.own && entry.code === 'quota' ? 'ownQuota' : entry.provider === 'gateway' && entry.code === 'quota' ? 'gatewayQuota' : entry.code;
      return (
        <p className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]" role="alert" data-testid="assistant-error">
          {t(`assistant.error.${key}`, { message: entry.message ?? '', provider: providerName(t, entry.provider), secret }).trim()}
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
