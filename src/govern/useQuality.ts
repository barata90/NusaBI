import { useCallback, useEffect, useState } from 'react';
import { runQuery } from '../app/services';
import { useTeamStore } from '../app/team';
import { useModelStore } from '../model/store';
import { localToday } from '../report/filterPane';
import { readRule, ruleProblem, ruleSql, type RuleResult } from './quality';

/** Menjalankan semua aturan setiap kali data atau aturannya berubah. */
export function useQualityResults(): { results: Map<string, RuleResult | 'gone'>; busy: boolean; again(): void } {
  const rules = useModelStore((s) => s.govern.rules);
  const dataVersion = useModelStore((s) => s.dataVersion);
  // Dibaca lewat server: aturannya sudah dijalankan di sana atas semua baris, bukan hanya baris peran pembacanya.
  const server = useTeamStore((s) => s.reading?.rules ?? null);
  const [turn, setTurn] = useState(0);
  const [state, setState] = useState<{ results: Map<string, RuleResult | 'gone'>; busy: boolean }>({ results: new Map(), busy: false });
  useEffect(() => {
    if (server) return setState({ results: new Map(Object.entries(server)), busy: false });
    let cancelled = false;
    const { tables, relationships, measures } = useModelStore.getState();
    const model = { tables, relationships, measures };
    setState((s) => ({ ...s, busy: rules.length > 0 }));
    void Promise.all(
      rules.map(async (r): Promise<[string, RuleResult | 'gone']> => {
        if (ruleProblem(r, model)) return [r.id, 'gone'];
        try {
          return [r.id, readRule(r, await runQuery(ruleSql(r, model, localToday())))];
        } catch {
          // Aturan yang tidak cocok dengan jenis kolomnya (mis. rentang pada teks) tidak menggagalkan aturan lain.
          return [r.id, 'gone'];
        }
      }),
    ).then((all) => !cancelled && setState({ results: new Map(all), busy: false }));
    return () => {
      cancelled = true;
    };
  }, [rules, dataVersion, turn, server]);
  return { ...state, again: useCallback(() => setTurn((n) => n + 1), []) };
}
