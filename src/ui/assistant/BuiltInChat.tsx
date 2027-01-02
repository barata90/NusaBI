import { useEffect, useMemo, useRef, useState } from 'react';
import { talk, undoTalk, useTalkStore, type TalkEntry } from '../../app/talk';
import { suggestions } from '../../app/talkIdeas';
import { useHistoryStore } from '../../app/history';
import { useUiStore } from '../../app/uiStore';
import { useLangStore, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { useReportStore } from '../../report/store';
import { Icon } from '../common/Icon';

/** Percakapan dengan mesin bawaan: daftar jawabannya, saran kalimat, dan kotak tulis. */
export function BuiltInChat() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const entries = useTalkStore((s) => s.entries);
  const busy = useTalkStore((s) => s.busy);
  const hasTables = useModelStore((s) => s.tables.length > 0);
  const version = useModelStore((s) => s.dataVersion);
  const page = useReportStore((s) => s.pages.find((p) => p.id === s.activePageId));
  const dark = useReportStore((s) => s.theme.mode);
  const [text, setText] = useState('');
  const [ideas, setIdeas] = useState<string[]>([]);
  const log = useRef<HTMLDivElement | null>(null);
  const charts = useMemo(() => page?.visuals.map((v) => v.type).join() ?? '', [page]);

  useEffect(() => {
    let current = true;
    if (!hasTables) return setIdeas([]);
    void suggestions().then((list) => current && setIdeas(list)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [hasTables, version, lang, charts, dark]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries.length, busy]);

  const send = (message: string) => {
    if (!message.trim() || busy) return;
    setText('');
    void talk(message);
  };

  return (
    <>
      <div ref={log} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2" aria-live="polite" data-testid="builtin-log">
        <p className="text-[var(--text-secondary)]">{t('talk.intro')}</p>
        {!hasTables && (
          <p className="rounded-md bg-[var(--accent-soft)] p-2">
            {t('composer.noData')}{' '}
            <button type="button" className="font-medium text-[var(--accent-text)] underline underline-offset-2" onClick={() => useUiStore.getState().setView('home')}>
              {t('nav.home')}
            </button>
          </p>
        )}
        {entries.map((e) => (
          <Entry key={e.id} entry={e} />
        ))}
        {busy && (
          <p className="text-[var(--text-muted)]" role="status">
            {t('talk.working')}
          </p>
        )}
      </div>
      <div className="space-y-2 border-t border-[var(--border)] px-3 py-2">
        {ideas.length > 0 && !busy && (
          <div className="flex flex-wrap gap-1.5" aria-label={t('talk.tryTitle')} role="group">
            {ideas.map((i) => (
              <button key={i} type="button" className="rounded-full border border-[var(--border-strong)] px-2.5 py-1 text-left text-[13px] text-[var(--text-secondary)] hover:bg-[var(--hover)]" onClick={() => send(i)}>
                {i}
              </button>
            ))}
          </div>
        )}
        <label className="sr-only" htmlFor="builtin-input">
          {t('agent.inputLabel')}
        </label>
        <textarea
          id="builtin-input"
          className="input min-h-[4.5rem] w-full py-2"
          maxLength={2000}
          placeholder={t('talk.placeholder')}
          value={text}
          disabled={!hasTables}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send(text);
          }}
          data-testid="builtin-input"
        />
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-primary" disabled={!hasTables || busy || !text.trim()} onClick={() => send(text)} data-testid="builtin-send">
            {t('talk.send')}
          </button>
          <span className="text-xs text-[var(--text-muted)]">{t('talk.enter')}</span>
        </div>
      </div>
    </>
  );
}

function Entry({ entry }: { entry: TalkEntry }) {
  const t = useT();
  const top = useHistoryStore((s) => s.past[s.past.length - 1]?.group ?? null);
  if (entry.kind === 'user')
    return (
      <p className="ml-6 rounded-lg bg-[var(--selected)] px-3 py-2 whitespace-pre-wrap" data-testid="builtin-user">
        {entry.text}
      </p>
    );
  return (
    <div className={`mr-4 rounded-lg px-3 py-2 ${entry.failed ? 'bg-[var(--warning-soft)] text-[var(--warning-text)]' : 'bg-[var(--hover)]'}`} data-testid="builtin-reply">
      <p>{entry.text}</p>
      {entry.choices && (
        <div className="mt-2 flex flex-col items-start gap-1">
          {entry.choices.map((c) => (
            <button key={c.label} type="button" className="btn h-auto min-h-7 px-2 py-1 text-left text-[13px] whitespace-normal" onClick={c.run}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      {!!entry.notes?.length && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[13px] text-[var(--accent-text)]">{t('talk.details', { n: entry.notes.length })}</summary>
          <ul className="mt-1 space-y-1 text-[13px] text-[var(--text-secondary)]">
            {entry.notes.map((n) => (
              <li key={n.text}>{n.text}</li>
            ))}
          </ul>
        </details>
      )}
      {entry.group && entry.group === top && (
        <button type="button" className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline" onClick={() => void undoTalk(entry.group!)}>
          <Icon name="undo" size={13} /> {t('talk.undo')}
        </button>
      )}
    </div>
  );
}

