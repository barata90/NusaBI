import { useState } from 'react';
import { useModelStore } from '../model/store';
import { onStep, useScenarioStore } from '../report/scenario';
import { useUiStore } from '../app/uiStore';
import type { VisualBodyProps } from './common';

/**
 * Penggeser skenario. Pembaca mencoba nilai lain tanpa mengubah laporan; penyusun laporan mengubah nilai
 * bawaannya. Semua visual yang memakai measure ini dihitung ulang.
 */
export function ParameterVisual({ visual, queries, env }: VisualBodyProps) {
  const field = queries.mainMeasures[0]!;
  const id = field.ref.kind === 'measure' ? field.ref.measureId : '';
  const measure = useModelStore((s) => s.measures.find((m) => m.id === id));
  const upsert = useModelStore((s) => s.upsertMeasure);
  const tried = useScenarioStore((s) => s.values[id]);
  const [set, reset] = [useScenarioStore((s) => s.set), useScenarioStore((s) => s.reset)];
  const reading = useUiStore((s) => s.reportMode === 'read');
  const [drag, setDrag] = useState<number | null>(null);
  if (!measure?.parameter) return null;
  const { min, max, step } = measure.parameter;
  const start = Number(measure.expression);
  const value = drag ?? tried ?? start;
  const say = (v: number) => env.valueText(field, v);
  const commit = (v: number) => {
    setDrag(null);
    if (reading) set(id, v);
    else {
      reset(id);
      if (v !== start) upsert({ ...measure, expression: String(v) });
    }
  };
  const moved = value !== start;
  return (
    // `safe`: bila judulnya panjang, isinya mulai di bawah judul itu, bukan menindihnya.
    <div className="analysis" style={{ justifyContent: 'safe center' }} role="group" aria-label={visual.title ?? field.name} data-chart-ready="true">
      <p className="flex items-baseline justify-between gap-3">
        <output className="text-[26px] leading-none font-bold tracking-tight tabular-nums">{say(value)}</output>
        {reading && moved && (
          <button type="button" className="text-[13px] font-semibold text-[var(--accent-text)] underline underline-offset-2" onClick={() => reset(id)}>
            {env.t('par.reset', { v: say(start) })}
          </button>
        )}
      </p>
      <input
        type="range"
        className="analysis-range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={field.name}
        aria-valuetext={say(value)}
        onChange={(e) => {
          const v = onStep(Number(e.target.value), measure.parameter!);
          // Pembaca melihat hasilnya selama menggeser; penyusun menyimpan satu nilai saat dilepas.
          if (reading) set(id, v);
          else setDrag(v);
        }}
        onPointerUp={() => drag !== null && commit(drag)}
        onKeyUp={() => drag !== null && commit(drag)}
        onBlur={() => drag !== null && commit(drag)}
        data-testid="parameter"
      />
      <p className="flex justify-between text-[12.5px] text-[var(--text-muted)] tabular-nums">
        <span>{say(min)}</span>
        <span>{say(max)}</span>
      </p>
    </div>
  );
}
