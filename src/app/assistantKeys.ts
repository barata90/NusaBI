import { create } from 'zustand';
import { acceptsOwnKey, isKeyShaped, type AssistantProvider } from '../assistant/contract';

/**
 * Kunci API milik pengguna sendiri untuk asisten. Kunci ada di memori tab ini; hanya bila pengguna memintanya, kunci disimpan di
 * localStorage browser. Kunci tidak pernah masuk ke laporan, riwayat, atau berkas yang diekspor.
 */

type Keys = Partial<Record<AssistantProvider, string>>;
const KEY = 'nusabi.assistantKeys';

function saved(): Keys {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string' && isKeyShaped(v))) as Keys;
  } catch {
    return {};
  }
}

const initial = saved();

export const useAssistantKeys = create<{ keys: Keys; remember: boolean }>(() => ({ keys: initial, remember: Object.keys(initial).length > 0 }));

function persist(): void {
  const { keys, remember } = useAssistantKeys.getState();
  try {
    if (remember && Object.keys(keys).length) localStorage.setItem(KEY, JSON.stringify(keys));
    else localStorage.removeItem(KEY);
  } catch {
    // localStorage tidak tersedia (mode privat); kunci tetap berlaku selama tab ini terbuka.
  }
}

/** Menyimpan kunci sebuah penyedia; teks kosong atau yang bukan kunci menghapusnya. */
export function setOwnKey(provider: AssistantProvider, key: string): void {
  const value = key.trim();
  useAssistantKeys.setState((s) => {
    const { [provider]: _old, ...rest } = s.keys;
    return { keys: acceptsOwnKey(provider) && isKeyShaped(value) ? { ...rest, [provider]: value } : rest };
  });
  persist();
}

export function rememberKeys(remember: boolean): void {
  useAssistantKeys.setState({ remember });
  persist();
}

export const ownKey = (provider: AssistantProvider | undefined): string | undefined => (provider ? useAssistantKeys.getState().keys[provider] : undefined);
