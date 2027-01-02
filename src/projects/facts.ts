import type { ReportFile } from '../report/serialize';
import type { ProjectFacts } from './catalog';

/** Angka di kartu sebuah proyek, dihitung dari berkas laporannya. Dipakai skrip penyalinnya dan ujinya. */
export function factsOf(report: ReportFile, bytes: number): ProjectFacts {
  const visuals = report.report.pages.flatMap((p) => p.visuals);
  return {
    savedAt: report.savedAt.slice(0, 10),
    bytes,
    tables: report.model.tables.length,
    rows: Object.values(report.data ?? {}).reduce((n, x) => n + x.rows, 0),
    relationships: report.model.relationships.length,
    measures: report.model.measures.length,
    visuals: visuals.length,
    kinds: new Set(visuals.map((v) => v.type)).size,
    pages: report.report.pages.map((p) => p.name),
  };
}
