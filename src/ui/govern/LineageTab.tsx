import { useMemo } from 'react';
import { reach, type Lineage, type NodeKind } from '../../govern/lineage';
import { useT } from '../../i18n';
import { useArea } from '../../visuals/SvgTip';

const COLUMNS: NodeKind[] = ['source', 'table', 'column', 'measure', 'visual', 'page'];
const MOST = 14;
const ROW = 34;
const HEAD = 30;

/** Asal-usul sebuah angka: dari berkas sampai halaman, hanya yang tersambung dengan yang dipilih. */
export function LineageTab({ lineage, picked, onPick }: { lineage: Lineage; picked: string; onPick(id: string): void }) {
  const t = useT();
  const [box, area] = useArea();
  const options = useMemo(() => [...lineage.nodes.values()].filter((n) => n.kind === 'measure' || n.kind === 'table' || n.kind === 'visual' || n.kind === 'column' || n.kind === 'source'), [lineage]);
  // Mula-mula ditampilkan measure yang paling banyak dipakai.
  const first = useMemo(() => {
    const measures = options.filter((n) => n.kind === 'measure').map((n) => ({ n, used: reach(lineage, n.id, 'down').size }));
    return measures.sort((a, b) => b.used - a.used)[0]?.n ?? options[0];
  }, [lineage, options]);
  const node = lineage.nodes.get(picked) ?? first;
  const view = useMemo(() => {
    if (!node) return null;
    const [up, down] = [reach(lineage, node.id, 'up'), reach(lineage, node.id, 'down')];
    const all = new Set([...up, ...down, node.id]);
    const columns = COLUMNS.map((kind) => {
      const list = [...all].map((id) => lineage.nodes.get(id)!).filter((n) => n.kind === kind).sort((a, b) => Number(b.id === node.id) - Number(a.id === node.id) || a.name.localeCompare(b.name));
      return { kind, list: list.slice(0, MOST), more: Math.max(0, list.length - MOST) };
    }).filter((c) => c.list.length);
    return { up, down, columns, edges: lineage.edges.filter(([a, b]) => all.has(a) && all.has(b)) };
  }, [lineage, node]);
  if (!node || !view) return null;
  const count = (set: Set<string>, kind: NodeKind) => [...set].filter((id) => lineage.nodes.get(id)!.kind === kind).length;
  const files = count(view.up, 'source');
  const visuals = count(view.down, 'visual');
  const gap = 46;
  const colW = Math.max(118, (area.w - gap * (view.columns.length - 1)) / view.columns.length);
  const width = view.columns.length * (colW + gap) - gap;
  const height = HEAD + Math.max(...view.columns.map((c) => c.list.length + (c.more ? 1 : 0))) * ROW + 6;
  const place = new Map(view.columns.flatMap((c, i) => c.list.map((n, j) => [n.id, { x: i * (colW + gap), y: HEAD + j * ROW }] as const)));
  return (
    <div className="gov-page">
      <label className="label max-w-xl">
        {t('lin.pick')}
        <select className="input mt-1 h-9 font-normal" value={node.id} onChange={(e) => onPick(e.target.value)} data-testid="lineage-pick">
          {(['measure', 'table', 'visual', 'column', 'source'] as const).map((k) => (
            <optgroup key={k} label={t(`cat.kind.${k}`)}>
              {options
                .filter((n) => n.kind === k)
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.kind === 'column' ? `${lineage.nodes.get(n.parent!)?.name}[${n.name}]` : n.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="gov-lead" aria-live="polite" data-testid="lineage-say">
        {t('lin.say', { name: node.name, files, visuals, p: count(view.down, 'page'), all: [...lineage.nodes.values()].filter((n) => n.kind === 'page').length })}
      </p>
      <div ref={box} className="min-h-0 flex-1 overflow-auto">
        {area.w > 0 && (
          <div className="relative" style={{ width, height }}>
            <svg width={width} height={height} className="absolute inset-0" aria-hidden="true">
              {view.edges.map(([a, b]) => {
                const [p, q] = [place.get(a), place.get(b)];
                if (!p || !q || q.x <= p.x) return null;
                const [x1, y1, x2, y2] = [p.x + colW, p.y + 14, q.x, q.y + 14];
                const own = a === node.id || b === node.id;
                return <path key={`${a}>${b}`} d={`M${x1} ${y1}C${x1 + 24} ${y1} ${x2 - 24} ${y2} ${x2} ${y2}`} fill="none" stroke={own ? 'var(--accent)' : 'var(--border-strong)'} strokeWidth={own ? 2 : 1} />;
              })}
            </svg>
            {view.columns.map((c, i) => (
              <div key={c.kind} className="absolute top-0" style={{ left: i * (colW + gap), width: colW }}>
                <h3 className="text-[13px] font-semibold text-[var(--text-secondary)]" style={{ height: HEAD }}>
                  {t(`cat.kind.${c.kind}`)}
                </h3>
                {c.list.map((n) => (
                  <div key={n.id} style={{ height: ROW }}>
                    <button
                      type="button"
                      onClick={() => onPick(n.id)}
                      aria-current={n.id === node.id ? 'true' : undefined}
                      className={`block h-7 w-full truncate rounded-md border px-2 text-left text-[13px] ${n.id === node.id ? 'border-[var(--accent)] bg-[var(--accent)] font-semibold text-[var(--accent-contrast)]' : 'border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--hover)]'}`}
                      title={n.name}
                    >
                      {n.name}
                    </button>
                  </div>
                ))}
                {c.more > 0 && <p className="px-2 text-[13px] text-[var(--text-muted)]">{t('lin.more', { n: c.more })}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="text-[13px] text-[var(--text-muted)]">{t('lin.hint')}</p>
    </div>
  );
}
