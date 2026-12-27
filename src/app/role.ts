import { create } from 'zustand';
import { browserEngine as engine } from '../engine/duckdb';
import { quoteIdent } from '../engine/sql';
import { modelForRole, roleSelects } from '../govern/access';
import { EMPTY_GOVERNANCE, type AccessRole } from '../govern/types';
import type { TableMeta } from '../model/types';
import { modelSnapshot, useModelStore } from '../model/store';
import type { ReportFile } from '../report/serialize';

/**
 * "Lihat sebagai peran": tabel dibaca dari pandangan (VIEW) yang sudah dipersempit, sehingga setiap angka sama
 * persis dengan yang akan dilihat penerima berkas peran itu.
 */
interface RoleState {
  role: AccessRole | null;
  tables: TableMeta[] | null;
}

export const useRoleStore = create<RoleState>(() => ({ role: null, tables: null }));

export async function viewAsRole(role: AccessRole | null): Promise<void> {
  if (!role) {
    useRoleStore.setState({ role: null, tables: null });
    return;
  }
  const { model, views } = modelForRole(modelSnapshot(), role);
  for (const v of views) await engine.exec(`CREATE OR REPLACE VIEW ${quoteIdent(v.name)} AS ${v.sql}`);
  useRoleStore.setState({ role, tables: model.tables });
}

// Perubahan data, model, atau perannya sendiri membuat pandangan lama tidak berlaku.
useModelStore.subscribe((s, before) => {
  const { role } = useRoleStore.getState();
  if (!role || (s.tables === before.tables && s.relationships === before.relationships && s.govern === before.govern)) return;
  const next = s.govern.roles.find((r) => r.id === role.id) ?? null;
  void viewAsRole(next).catch(() => useRoleStore.setState({ role: null, tables: null }));
});

/** Banyaknya baris yang terlihat per tabel, dan tabel yang tidak terhubung dengan syarat peran sehingga tetap terlihat utuh. */
export async function roleRows(role: AccessRole): Promise<{ limited: Array<{ table: TableMeta; left: number; all: number }>; whole: TableMeta[] }> {
  const model = modelSnapshot();
  const selects = roleSelects(model, role);
  const out = [];
  const whole: TableMeta[] = [];
  for (const table of model.tables) {
    const sql = selects[table.id];
    if (!sql) {
      whole.push(table);
      continue;
    }
    const r = await engine.query(`SELECT (SELECT count(*) FROM (${sql})), (SELECT count(*) FROM ${quoteIdent(table.sqlName)})`);
    out.push({ table, left: Number(r.rows[0]?.[0] ?? 0), all: Number(r.rows[0]?.[1] ?? 0) });
  }
  return { limited: out, whole };
}

/**
 * Berkas untuk satu peran. Yang ditulis adalah isi tabel jadi yang sudah dipersempit, tanpa data mentah dan tanpa
 * langkah transformasi, sehingga baris lain benar-benar tidak ada di berkasnya. Daftar peran ikut dibuang.
 */
export async function fileForRole(file: ReportFile, role: AccessRole, encode: (sql: string, count: string) => Promise<NonNullable<ReportFile['data']>[string]>): Promise<ReportFile> {
  const model = modelSnapshot();
  const selects = roleSelects(model, role);
  const data: NonNullable<ReportFile['data']> = {};
  for (const table of model.tables) {
    const sql = selects[table.id] ?? `SELECT * FROM ${quoteIdent(table.sqlName)}`;
    data[table.id] = await encode(sql, `SELECT count(*) FROM (${sql})`);
  }
  return {
    ...file,
    name: `${file.name} - ${role.name}`,
    model: {
      ...file.model,
      tables: file.model.tables.map(({ steps: _steps, rawSqlName: _raw, rawColumns: _columns, stepIssues: _issues, ...t }) => ({ ...t, source: { format: 'parquet', fileName: `${t.name}.parquet` } }) as TableMeta),
      govern: { ...(file.model.govern ?? EMPTY_GOVERNANCE), roles: [] },
    },
    data,
  };
}
