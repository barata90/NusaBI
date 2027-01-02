import { isAssistantProvider, type AssistantProvider } from '../../assistant/contract';

/** Yang menjawab di panel asisten: mesin bawaan di browser, atau sebuah penyedia model bahasa. */
export type Engine = 'builtin' | AssistantProvider;

const KEY = 'nusabi.assistantProvider';

/** Pilihan terakhir di browser ini; null bila belum pernah memilih. */
export function savedEngine(): Engine | null {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'builtin' || isAssistantProvider(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveEngine(engine: Engine): void {
  try {
    localStorage.setItem(KEY, engine);
  } catch {
    // localStorage tidak tersedia (mode privat); pilihan hanya berlaku selama panel terbuka.
  }
}
