import { useCallback, useEffect, useState } from 'react';
import { runQuery } from '../app/services';
import { useTeamStore } from '../app/team';
import { useModelStore } from '../model/store';
import { localToday } from '../report/filterPane';
import { readRule, ruleProblem, ruleSql, type RuleResult } from './quality';

/** Menjalankan semua aturan setiap kali data atau aturannya berubah. Sampai selesai, hasil sebelumnya tetap tampil. */
export function useQualityResults(): { results: Map<string, RuleResult | 'gone'>; again(): void } {
  const rules = useModelStore((s) => s.govern.rules);
  const dataVersion = useModelStore((s) => s.dataVersion);
  // Dibaca lewat server: aturannya sudah dijalankan di sana atas semua baris, bukan hanya baris peran pembacanya.
  const server = useTeamStore((s) => s.reading?.rules ?? null);
  const [turn, setTurn] = useState(0);
  const [results, setResults] = useState<Map<string, RuleResult | 'gone'>>(new Map());
  useEffect(() => {
    if (server) return setResults(new Map(Object.entries(server)));
    let cancelled = false;
    const { tables, relationships, measures } = useModelStore.getState();
    const model = { tables, relationships, measures };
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
    ).then((all) => !cancelled && setResults(new Map(all)));
    return () => {
      cancelled = true;
    };
  }, [rules, dataVersion, turn, server]);
  return { results, again: useCallback(() => setTurn((n) => n + 1), []) };
}
