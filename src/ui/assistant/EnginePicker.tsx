import { useState } from 'react';
import type { AssistantAvailability } from '../../app/assistant';
import { rememberKeys, setOwnKey, useAssistantKeys } from '../../app/assistantKeys';
import type { AssistantProvider } from '../../assistant/contract';
import { useT, type TFunction } from '../../i18n';
import type { Engine } from './engine';

/** Penyedia yang ditawarkan dengan kunci pengguna sendiri bila servernya tidak memilikinya. */
const WITH_OWN_KEY = ['deepseek', 'openrouter'] as const;

export const providerName = (t: TFunction, provider: AssistantProvider | null | undefined): string => (provider ? t(`assistant.provider.${provider}`) : t('assistant.provider.none'));

const ownable = (a: AssistantAvailability | null) => (a?.ownKey ? WITH_OWN_KEY.filter((p) => !a.providers.includes(p)) : []);

/** Penyedia ini hanya dapat dipakai dengan kunci milik pengguna. */
export const needsOwnKey = (a: AssistantAvailability | null, provider: AssistantProvider | null): provider is (typeof WITH_OWN_KEY)[number] => !!provider && (ownable(a) as readonly string[]).includes(provider);

export const engineAvailable = (a: AssistantAvailability, engine: Engine): boolean => engine === 'builtin' || a.providers.includes(engine) || needsOwnKey(a, engine);

/** Pilihan mesin: bawaan, penyedia yang dipasang situs ini, lalu penyedia dengan kunci sendiri. */
export function EngineSelect({ id, value, availability, onChange, className = '' }: { id: string; value: Engine; availability: AssistantAvailability | null; onChange(engine: Engine): void; className?: string }) {
  const t = useT();
  const own = ownable(availability);
  return (
    <select id={id} className={`input h-8 min-w-0 ${className}`} value={value} onChange={(e) => onChange(e.target.value as Engine)} data-testid={id}>
      <option value="builtin">{t('talk.builtin')}</option>
      {(availability?.providers ?? []).map((p) => (
        <option key={p} value={p}>
          {providerName(t, p)}
        </option>
      ))}
      {own.length > 0 && (
        <optgroup label={t('assistant.own.group')}>
          {own.map((p) => (
            <option key={p} value={p}>
              {providerName(t, p)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

/** Kolom kunci milik pengguna; isinya hanya disimpan di browser ini, dan hanya bila diminta. */
export function OwnKeyField({ provider }: { provider: (typeof WITH_OWN_KEY)[number] }) {
  const t = useT();
  const stored = useAssistantKeys((s) => s.keys[provider]);
  const remember = useAssistantKeys((s) => s.remember);
  const [value, setValue] = useState(stored ?? '');
  const name = providerName(t, provider);
  return (
    <div className="space-y-1.5 rounded-md border border-[var(--border)] p-2.5" data-testid="own-key">
      <label className="block font-medium" htmlFor="own-key">
        {t('assistant.own.label', { provider: name })}
      </label>
      <input
        id="own-key"
        type="password"
        className="input h-8 w-full"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setOwnKey(provider, e.target.value);
        }}
      />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={remember} onChange={(e) => rememberKeys(e.target.checked)} />
        {t('assistant.own.remember')}
      </label>
      <p className="text-xs text-[var(--text-secondary)]">
        {t(`assistant.own.help.${provider}`)} {t('assistant.own.privacy', { provider: name })}
      </p>
    </div>
  );
}
