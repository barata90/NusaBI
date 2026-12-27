import { useCallback, useEffect, useState } from 'react';
import { runQuery } from '../app/services';
import { useModelStore } from '../model/store';
import { localToday } from '../report/filterPane';
import { readRule, ruleProblem, ruleSql, type RuleResult } from './quality';

/** Menjalankan semua aturan setiap kali data atau aturannya berubah. */
export function useQualityResults(): { results: Map<string, RuleResult | 'gone'>; busy: boolean; again(): void } {
  const rules = useModelStore((s) => s.govern.rules);
  const dataVersion = useModelStore((s) => s.dataVersion);
  const [turn, setTurn] = useState(0);
  const [state, setState] = useState<{ results: Map<string, RuleResult | 'gone'>; busy: boolean }>({ results: new Map(), busy: false });
  useEffect(() => {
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
  }, [rules, dataVersion, turn]);
  return { ...state, again: useCallback(() => setTurn((n) => n + 1), []) };
}
