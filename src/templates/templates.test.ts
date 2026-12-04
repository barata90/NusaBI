import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_URLS } from '../app/templateDemo';
import { quoteIdent } from '../engine/sql';
import type { Scalar } from '../model/filters';
import type { ModelSnapshot, TableMeta } from '../model/types';
import { VISUALS } from '../visuals/registry';
import { VisualQueryBuilder } from '../visuals/query';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { importCsvLikeApp, ROOT } from '../test/importNode';
import { nodeEngine } from '../test/loadReport';
import { materializePlan, type AppliedTemplate } from './apply';
import { TEMPLATES, templateById } from './index';
import { normalizeName, suggestMapping } from './match';
import { fillRows, planTemplate, type TemplatePlan } from './plan';
import type { TemplateDef, TemplateLocale, TemplateMapping, Text2 } from './types';
import { validateMapping, type ValidationResult } from './validate';

/**
 * Template laporan diterapkan pada dataset demo (sintetis dan riil) dengan jalur aplikasi: impor CSV,
 * pencocokan otomatis, validasi, rencana, materialisasi. Angka measure dibandingkan dengan SQL langsung
 * pada data mentah, dan setiap visual halaman hasil harus dapat dihitung tanpa galat.
 */

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

interface Run {
  db: TestDb;
  tpl: TemplateDef;
  locale: TemplateLocale;
  before: TableMeta[];
  mapping: TemplateMapping;
  validation: ValidationResult;
  plan: TemplatePlan;
  applied: AppliedTemplate;
  model: ModelSnapshot;
  builder: VisualQueryBuilder;
  /** Nilai measure template (id template) pada pengelompokan kolom template `[tabel, kolom]`. */
  rows(measure: string, keys?: Array<[string, string]>): Scalar[][];
  value(measure: string): number;
  /** Nama tabel fisik data mentah tabel pengguna (sebelum langkah template). */
  raw(file: string): string;
}

async function run(templateId: string, files: string[], locale: TemplateLocale, adjust?: (m: TemplateMapping, tables: TableMeta[]) => void): Promise<Run> {
  const db = await createTestDb();
  const before: TableMeta[] = [];
  for (const f of files) before.push(await importCsvLikeApp(db, f, before, f.split('/').pop()!));
  const tpl = templateById(templateId)!;
  const mapping = suggestMapping(tpl, before, locale);
  adjust?.(mapping, before);
  const validation = await validateMapping(db, tpl, mapping, before);
  let n = 0;
  const plan = planTemplate({
    tpl,
    mapping,
    columns: validation.columns,
    categories: validation.categories,
    tables: before,
    relationships: [],
    measures: [],
    pageNames: [],
    newId: (p) => `${p}_${++n}`,
  });
  const applied = await materializePlan(nodeEngine(db), plan, { tables: before, relationships: [], measures: [] });
  const model: ModelSnapshot = { tables: applied.tables, relationships: applied.relationships, measures: applied.measures };
  const builder = new VisualQueryBuilder(model);
  const measureId = (id: string) => model.measures.find((m) => m.name === tpl.measures.find((x) => x.id === id)!.name[locale])!.id;
  const column = (t: string, c: string) => {
    const tableId = plan.tableIds[t]!;
    if (t === 'calendar') {
      const cal = model.tables.find((x) => x.id === tableId)!;
      const names: Record<string, number> = { date: 0, year: 1, quarter: 2, month: 3, monthName: 4, yearMonth: 8 };
      return { kind: 'column' as const, tableId, column: cal.columns[names[c]!]!.name };
    }
    const def = tpl.tables.find((x) => x.id === t)!;
    return { kind: 'column' as const, tableId, column: def.columns.find((x) => x.id === c)!.name[locale] };
  };
  const rows = (measure: string, keys: Array<[string, string]> = []) => {
    const q = builder.plan(
      keys.map(([t, c]) => builder.resolve(column(t, c))),
      [builder.compile(builder.resolve({ kind: 'measure', measureId: measureId(measure) }))],
      [],
    );
    return db.run(q.sql).rows;
  };
  return {
    db,
    tpl,
    locale,
    before,
    mapping,
    validation,
    plan,
    applied,
    model,
    builder,
    rows,
    value: (measure) => Number(rows(measure)[0]![0]),
    raw: (file) => {
      const t = applied.tables.find((x) => x.id === file)!;
      return quoteIdent(t.rawSqlName ?? t.sqlName);
    },
  };
}

/** Semua visual halaman hasil dapat dihitung (setiap SQL rencana kueri berjalan). */
function expectVisualsRun(r: Run) {
  for (const page of r.plan.pages) {
    for (const v of page.visuals) {
      const q = r.builder.build(v, [], undefined);
      for (const p of Object.values(q.plans)) expect(() => r.db.run(p.sql), `${page.name}/${v.title ?? v.type}`).not.toThrow();
    }
  }
}

const codes = (issues: Array<{ code: string; table: string; column?: string }>) => issues.map((i) => `${i.code}:${i.table}${i.column ? `.${i.column}` : ''}`).sort();
const skippedNames = (r: Run) => r.applied.skipped.map((s) => `${s.kind}:${s.name || s.visualType}`).sort();

// -----------------------------------------------------------------------------

describe('definisi template', () => {
  const texts = (tpl: TemplateDef): Text2[] => [
    tpl.name,
    tpl.description,
    ...tpl.tables.flatMap((t) => [t.name, t.description, ...t.columns.flatMap((c) => [c.name, c.description, ...(c.derive ?? []).map((d) => d.label), ...(c.categories ?? []).map((k) => k.label)])]),
    ...tpl.measures.flatMap((m) => [m.name, ...(m.description ? [m.description] : [])]),
    ...tpl.pages.flatMap((p) => [p.name, ...p.visuals.flatMap((v) => (v.title ? [v.title] : []))]),
  ];

  it.each(TEMPLATES.map((t) => [t.id, t] as const))('%s: rujukan, teks dua bahasa, dan tata letak konsisten', (_, tpl) => {
    const table = (id: string) => tpl.tables.find((t) => t.id === id);
    const hasColumn = (t: string, c: string) => (t === 'calendar' ? ['date', 'year', 'month', 'monthName', 'yearMonth'].includes(c) : !!table(t)?.columns.some((x) => x.id === c));
    for (const text of texts(tpl)) {
      expect(text.id.trim()).not.toBe('');
      expect(text.en.trim()).not.toBe('');
      expect(text.id + text.en).not.toMatch(/—/);
    }
    expect(new Set(tpl.tables.map((t) => t.id)).size).toBe(tpl.tables.length);
    expect(tpl.tables.some((t) => t.role === 'fact' && t.required)).toBe(true);
    for (const t of tpl.tables) {
      expect(new Set(t.columns.map((c) => c.id)).size).toBe(t.columns.length);
      // Nama kolom unik per bahasa (kolom diganti nama ke nama template).
      for (const L of ['id', 'en'] as const) expect(new Set(t.columns.map((c) => c.name[L].toLowerCase())).size).toBe(t.columns.length);
      for (const s of [...t.synonyms, ...t.columns.flatMap((c) => [...c.synonyms, ...(c.categories ?? []).flatMap((k) => k.synonyms)])]) expect(normalizeName(s)).toBe(s);
      for (const c of t.columns) for (const d of c.derive ?? []) for (const n of d.needs) expect(hasColumn(t.id, n)).toBe(true);
      if (t.role === 'dimension') {
        expect(t.key && hasColumn(t.id, t.key)).toBeTruthy();
        if (t.fromFact) expect(hasColumn(t.fromFact.table, t.fromFact.factKey)).toBe(true);
      }
    }
    for (const r of tpl.relationships) {
      expect(hasColumn(r.from.table, r.from.column)).toBe(true);
      expect(table(r.to.table)?.key).toBe(r.to.column);
    }
    expect(hasColumn(tpl.calendar.table, tpl.calendar.column)).toBe(true);
    for (const d of tpl.calendar.dateColumns) expect(table(d.table)?.columns.find((c) => c.id === d.column)?.type).toBe('date');

    // Penanda ekspresi measure merujuk tabel/kolom/measure (yang didefinisikan lebih dulu)/kategori yang ada.
    const categories = new Set(tpl.tables.flatMap((t) => t.columns.flatMap((c) => (c.categories ?? []).map((k) => k.id))));
    const seen = new Set<string>();
    for (const m of tpl.measures) {
      expect(table(m.table)).toBeDefined();
      for (const v of m.variants) {
        for (const [, kind, a, b] of v.expression.matchAll(/\{([tcms]):([A-Za-z0-9_]+)(?:\.([A-Za-z0-9_]+))?\}/g)) {
          if (kind === 't') expect(table(a!)).toBeDefined();
          if (kind === 'c') expect(hasColumn(a!, b!), `${m.id}: ${a}.${b}`).toBe(true);
          if (kind === 'm') expect(seen.has(a!), `${m.id}: {m:${a}}`).toBe(true);
          if (kind === 's') expect(categories.has(a!)).toBe(true);
        }
        expect(v.expression.replace(/\{[tcms]:[A-Za-z0-9_.]+\}/g, '')).not.toMatch(/[{}]/);
      }
      seen.add(m.id);
    }

    // Visual: well sesuai jenis visual, tidak keluar grid 24 kolom, tidak saling tumpang tindih.
    for (const p of tpl.pages) {
      for (const t of p.requires ?? []) expect(table(t)).toBeDefined();
      const ids = new Set<string>();
      for (const v of p.visuals) {
        expect(ids.has(v.id)).toBe(false);
        ids.add(v.id);
        const wells = new Set(VISUALS[v.type].wells.map((w) => w.id));
        for (const [well, refs] of Object.entries(v.fields)) {
          expect(wells.has(well as never), `${p.id}/${v.id}: ${well}`).toBe(true);
          for (const ref of refs ?? []) {
            if (ref.kind === 'measure') expect(seen.has(ref.measure)).toBe(true);
            else expect(hasColumn(ref.table, ref.column), `${p.id}/${v.id}: ${ref.table}.${ref.column}`).toBe(true);
          }
        }
        expect(v.layout.x >= 0 && v.layout.w > 0 && v.layout.x + v.layout.w <= 24).toBe(true);
      }
      for (const a of p.visuals) {
        for (const b of p.visuals) {
          if (a === b) continue;
          const overlap = a.layout.x < b.layout.x + b.layout.w && b.layout.x < a.layout.x + a.layout.w && a.layout.y < b.layout.y + b.layout.h && b.layout.y < a.layout.y + a.layout.h;
          expect(overlap, `${p.id}: ${a.id} × ${b.id}`).toBe(false);
        }
      }
    }
  });
});

describe('aset demo dan tata letak', () => {
  it('setiap berkas demo template ada di datasets/ dan terdaftar sebagai aset statis', () => {
    for (const tpl of TEMPLATES) {
      expect(tpl.demo, tpl.id).toBeDefined();
      for (const f of tpl.demo!.files) {
        expect(existsSync(join(ROOT, f)), f).toBe(true);
        expect(DEMO_URLS[f], f).toBeTruthy();
      }
    }
  });

  it('visual yang dilewati: visual sebaris dilebarkan mengisi rentang baris, tanpa tumpang tindih', () => {
    // Baris tiga visual (8 + 8 + 8), visual tengah dilewati.
    const a = { x: 0, y: 14, w: 8, h: 10 };
    const c = { x: 16, y: 14, w: 8, h: 10 };
    fillRows([a, c], [{ x: 8, y: 14, w: 8, h: 10 }]);
    expect([a, c]).toEqual([
      { x: 0, y: 14, w: 12, h: 10 },
      { x: 12, y: 14, w: 12, h: 10 },
    ]);
    // Visual pertama dilewati; satu-satunya visual tersisa mengisi seluruh baris.
    const m = { x: 14, y: 0, w: 10, h: 12 };
    fillRows([m], [{ x: 0, y: 0, w: 14, h: 12 }]);
    expect(m).toEqual({ x: 0, y: 0, w: 24, h: 12 });
    // Visual tinggi dari baris lain menempati celah: baris dibiarkan.
    const left = { x: 0, y: 4, w: 8, h: 4 };
    const tall = { x: 8, y: 0, w: 8, h: 12 };
    const right = { x: 16, y: 4, w: 8, h: 4 };
    fillRows([left, tall, right], [{ x: 8, y: 4, w: 8, h: 4 }]);
    expect(left).toEqual({ x: 0, y: 4, w: 8, h: 4 });
    expect(right).toEqual({ x: 16, y: 4, w: 8, h: 4 });
  });
});

describe('kegagalan saat materialisasi', () => {
  it('tabel baru dibuang dan tabel pengguna kembali ke nama fisik dan isi semula', async () => {
    const db = await createTestDb();
    const before: TableMeta[] = [];
    for (const f of ['samples/penjualan.csv', 'samples/produk.csv', 'samples/toko.csv']) before.push(await importCsvLikeApp(db, f, before, f.split('/').pop()!));
    const tpl = templateById('sales')!;
    const mapping = suggestMapping(tpl, before, 'id');
    const validation = await validateMapping(db, tpl, mapping, before);
    let n = 0;
    const plan = planTemplate({ tpl, mapping, columns: validation.columns, categories: validation.categories, tables: before, relationships: [], measures: [], pageNames: [], newId: (p) => `${p}_${++n}` });
    expect(plan.modified.length).toBe(3);
    const calendar = plan.tables.find((t) => plan.created.includes(t.id) && t.source.format === 'calendar')!;

    const physical = () => db.run(`SELECT table_name FROM duckdb_tables() ORDER BY 1`).rows.map((r) => String(r[0]));
    const content = (t: TableMeta) => ({ columns: db.run(`DESCRIBE ${quoteIdent(t.sqlName)}`).rows.map((r) => `${String(r[0])}:${String(r[1])}`), rows: db.run(`SELECT * FROM ${quoteIdent(t.sqlName)} ORDER BY ALL`).rows });
    const namesBefore = physical();
    const contentBefore = before.map(content);

    // Engine gagal saat tabel tanggal dibuat: tabel pengguna sudah dipisah dan dimaterialisasi ulang.
    const engine = nodeEngine(db);
    let failed = false;
    const failing = {
      ...engine,
      exec: async (sql: string) => {
        if (sql.includes(quoteIdent(calendar.sqlName)) && /CREATE/i.test(sql)) {
          failed = true;
          throw new Error('gagal uji');
        }
        return engine.exec(sql);
      },
    };
    await expect(materializePlan(failing, plan, { tables: before, relationships: [], measures: [] })).rejects.toThrow('gagal uji');
    expect(failed).toBe(true);
    expect(physical()).toEqual(namesBefore);
    expect(before.map(content)).toEqual(contentBefore);
  }, 60_000);
});

// -----------------------------------------------------------------------------

describe('template penjualan', () => {
  describe('Online Retail II (UCI): satu tabel transaksi, dimensi produk dibentuk dari fakta', () => {
    let r: Run;
    beforeAll(async () => {
      r = await run('sales', ['datasets/terbuka/penjualan-online-retail-uci/transaksi.csv'], 'id');
    }, 120_000);

    it('pencocokan otomatis memetakan kolom bahasa Inggris dan membentuk nilai dari jumlah × harga', () => {
      const cols = (t: string) => Object.fromEntries(Object.entries(r.mapping.tables[t]!.columns).map(([k, v]) => [k, v.userColumn]));
      expect(r.mapping.tables.sales!.source).toEqual({ kind: 'table', userTableId: 'transaksi.csv' });
      expect(cols('sales')).toEqual({
        date: 'InvoiceDate',
        transaction: 'Invoice',
        product: 'StockCode',
        store: null,
        quantity: 'Quantity',
        price: 'Price',
        amount: null,
        customer: 'Customer ID',
        region: 'Country',
      });
      expect(r.mapping.tables.product!.source).toEqual({ kind: 'fromFact' });
      expect(cols('product')).toEqual({ code: 'StockCode', name: 'Description', category: null });
      expect(r.mapping.tables.store!.source).toEqual({ kind: 'none' });
      expect(r.validation.ok).toBe(true);
      // Waktu dipotong, nilai dibentuk, deskripsi produk berbeda-beda per kode (data riil).
      expect(codes(r.validation.warnings)).toEqual(
        ['attributeConflicts:product', 'derived:sales.amount', 'optionalMissing:product.category', 'optionalMissing:sales.store', 'tableSkipped:store', 'timeDropped:sales.date'].sort(),
      );
      expect(r.applied.issues).toEqual([]);
    });

    it('angka measure sama dengan SQL langsung pada data mentah', () => {
      const t = r.raw('transaksi.csv');
      const one = (sql: string) => Number(r.db.run(sql).rows[0]![0]);
      expect(close(r.value('sales'), one(`SELECT sum("Quantity" * "Price") FROM ${t}`))).toBe(true);
      expect(r.value('transactions')).toBe(one(`SELECT count(DISTINCT "Invoice") FROM ${t}`));
      expect(r.value('customers')).toBe(one(`SELECT count(DISTINCT "Customer ID") FROM ${t}`));
      expect(r.value('units')).toBe(one(`SELECT sum("Quantity") FROM ${t}`));
      const byYear = r.rows('sales', [['calendar', 'year']]).map(([y, v]) => [Number(y), Number(v)]);
      const expected = r.db.run(`SELECT year("InvoiceDate") AS y, sum("Quantity" * "Price") FROM ${t} GROUP BY 1 ORDER BY 1`).rows.map(([y, v]) => [Number(y), Number(v)]);
      expect(byYear.map(([y]) => y)).toEqual(expected.map(([y]) => y));
      byYear.forEach(([, v], i) => expect(close(v!, expected[i]![1]!)).toBe(true));
      // Pertumbuhan 2011 terhadap 2010.
      const growth = Object.fromEntries(r.rows('growth', [['calendar', 'year']]).map(([y, v]) => [Number(y), Number(v)]));
      const s = Object.fromEntries(expected);
      expect(close(growth[2011]!, (s[2011]! - s[2010]!) / s[2010]!)).toBe(true);
      // Dimensi produk: satu baris per kode produk.
      const product = r.applied.tables.find((x) => x.id === r.plan.tableIds.product)!;
      expect(product.rowCount).toBe(one(`SELECT count(DISTINCT "StockCode") FROM ${t}`));
    });

    it('visual tanpa data (toko, kategori) dilewati; visual lain dapat dihitung', () => {
      expect(skippedNames(r)).toEqual(['visual:Penjualan per Kategori', 'visual:Penjualan per Toko']);
      expect(r.plan.pages.map((p) => p.name)).toEqual(['Ringkasan Penjualan', 'Produk dan Pelanggan']);
      expectVisualsRun(r);
    });
  });

  describe('NusaMart (contoh aplikasi): tabel produk dan toko sendiri, bahasa Inggris', () => {
    let r: Run;
    beforeAll(async () => {
      r = await run('sales', ['samples/penjualan.csv', 'samples/produk.csv', 'samples/toko.csv'], 'en');
    }, 120_000);

    it('tabel dimensi dipilih dari tabel pengguna; relasi aktif dibuat', () => {
      expect(r.mapping.tables.product!.source).toEqual({ kind: 'table', userTableId: 'produk.csv' });
      expect(r.mapping.tables.store!.source).toEqual({ kind: 'table', userTableId: 'toko.csv' });
      expect(r.validation.ok).toBe(true);
      expect(r.applied.relationships.map((x) => [x.fromColumn, x.toColumn, x.active])).toEqual([
        ['Product Code', 'Product Code', true],
        ['Store Code', 'Store Code', true],
        ['Date', 'Date', true],
      ]);
      // Nama tabel mengikuti bahasa template; kolom pengguna lain tetap ada.
      expect(r.applied.tables.map((t) => t.name)).toEqual(['Sales', 'Products', 'Stores', 'Calendar']);
      expect(r.applied.tables[0]!.columns.map((c) => c.name)).toContain('metode_bayar');
    });

    it('angka per toko sama dengan SQL langsung', () => {
      const sales = r.raw('penjualan.csv');
      const toko = r.raw('toko.csv');
      const expected = r.db.run(`SELECT t.nama_toko, sum(p.nilai_penjualan) FROM ${sales} p JOIN ${toko} t USING (id_toko) GROUP BY 1 ORDER BY 1`).rows;
      const got = r.rows('sales', [['store', 'name']]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(got.map(([k, v]) => [k, Number(v)])).toEqual(expected.map(([k, v]) => [k, Number(v)]));
      expect(r.value('transactions')).toBe(6211);
      expect(skippedNames(r)).toEqual(['measure:Customers', 'visual:Sales by Customer', 'visual:Sales by Region', 'visual:card']);
      expectVisualsRun(r);
    });
  });
});

// -----------------------------------------------------------------------------

describe('template keuangan', () => {
  describe('jurnal sintetis (debit/kredit) dengan anggaran', () => {
    let r: Run;
    beforeAll(async () => {
      r = await run(
        'finance',
        ['datasets/sintetis/keuangan/jurnal.csv', 'datasets/sintetis/keuangan/akun.csv', 'datasets/sintetis/keuangan/unit.csv', 'datasets/sintetis/keuangan/anggaran.csv'],
        'id',
      );
    }, 120_000);

    it('kelompok akun dipetakan ke Pendapatan/Beban; kelompok neraca tidak dipakai', () => {
      expect(r.validation.ok).toBe(true);
      const values = Object.fromEntries(r.validation.categories['account.type']!.map((v) => [v.value, v.category]));
      expect(values).toEqual({ Aset: null, Liabilitas: null, Ekuitas: null, Pendapatan: 'revenue', 'Beban Pokok': 'expense', 'Beban Operasional': 'expense' });
      const unmapped = r.validation.warnings.find((w) => w.code === 'categoryUnmapped')!;
      expect(unmapped.sample?.sort()).toEqual(['Aset', 'Ekuitas', 'Liabilitas']);
      // Tanggal anggaran dibentuk dari tahun dan bulan; nilai transaksi dari debit − kredit.
      expect(codes(r.validation.warnings.filter((w) => w.code === 'derived'))).toEqual(['derived:budget.date', 'derived:ledger.amount']);
      expect(r.plan.skipped).toEqual([]);
      expect(r.applied.relationships).toHaveLength(6);
    });

    it('pendapatan, beban, dan anggaran per tahun sama dengan SQL langsung', () => {
      const j = r.raw('jurnal.csv');
      const a = r.raw('akun.csv');
      const g = r.raw('anggaran.csv');
      const sql = (expr: string, kelompok: string) =>
        r.db.run(`SELECT year(j.tanggal), ${expr} FROM ${j} j JOIN ${a} a USING (kode_akun) WHERE ${kelompok} GROUP BY 1 ORDER BY 1`).rows.map(([y, v]) => [Number(y), Number(v)]);
      const got = (m: string) => r.rows(m, [['calendar', 'year']]).map(([y, v]) => [Number(y), Number(v)]);
      expect(got('revenue')).toEqual(sql('sum(kredit - debit)', `a.kelompok = 'Pendapatan'`));
      expect(got('expense')).toEqual(sql('sum(debit - kredit)', `a.kelompok LIKE 'Beban%'`));
      const budget = r.db.run(`SELECT g.tahun, sum(anggaran) FROM ${g} g JOIN ${a} a USING (kode_akun) WHERE a.kelompok LIKE 'Beban%' GROUP BY 1 ORDER BY 1`).rows.map(([y, v]) => [Number(y), Number(v)]);
      expect(got('budgetExpense')).toEqual(budget);
      // Serapan per unit = beban / anggaran beban unit itu.
      const absorption = r.rows('expenseAbsorption', [['unit', 'name']]);
      expect(absorption).toHaveLength(5);
      for (const [, v] of absorption) expect(Number(v)).toBeGreaterThan(0.8);
      expectVisualsRun(r);
    });
  });

  describe('INDO-DAPOER (World Bank): realisasi APBD per tahun, satu kolom nilai, bahasa Inggris', () => {
    let r: Run;
    beforeAll(async () => {
      r = await run('finance', ['datasets/terbuka/keuangan-daerah-world-bank/realisasi_apbd.csv', 'datasets/terbuka/keuangan-daerah-world-bank/indicators.csv'], 'en');
    }, 120_000);

    it('tanggal dibentuk dari tahun; unit dibentuk dari kolom provinsi; halaman anggaran tidak dibuat', () => {
      expect(r.validation.ok).toBe(true);
      expect(r.mapping.tables.ledger!.columns.year!.userColumn).toBe('year');
      expect(r.mapping.tables.unit!.source).toEqual({ kind: 'fromFact' });
      expect(r.validation.categories['account.type']!.map((v) => [v.value, v.category])).toEqual([
        ['Revenue', 'revenue'],
        ['Expenditure', 'expense'],
      ]);
      expect(r.plan.pages.map((p) => p.name)).toEqual(['Financial Overview', 'Account Detail']);
      expect(skippedNames(r)).toEqual([
        'measure:Expense Budget',
        'measure:Expense Budget Utilization',
        'measure:Revenue Achievement',
        'measure:Revenue Budget',
        'page:Budget',
      ]);
    });

    it('pendapatan dan belanja per provinsi per tahun sama dengan total yang dilaporkan World Bank', async () => {
      const totals = await importCsvLikeApp(r.db, 'datasets/terbuka/keuangan-daerah-world-bank/reported_totals.csv', r.applied.tables, 'totals');
      const reported = r.db.run(`SELECT region, year, total_revenue_idr, total_expenditure_idr FROM ${quoteIdent(totals.sqlName)}`).rows;
      expect(reported).toHaveLength(304);
      const key = (row: Scalar[]) => `${String(row[0])}|${Number(row[1])}`;
      const revenue = new Map(r.rows('revenue', [['unit', 'name'], ['calendar', 'year']]).map((row) => [key(row), Number(row[2])]));
      const expense = new Map(r.rows('expense', [['unit', 'name'], ['calendar', 'year']]).map((row) => [key(row), Number(row[2])]));
      let compared = 0;
      for (const row of reported) {
        if (row[2] !== null) {
          expect(close(revenue.get(key(row))!, Number(row[2])), `${key(row)} revenue`).toBe(true);
          compared++;
        }
        if (row[3] !== null) {
          expect(close(expense.get(key(row))!, Number(row[3])), `${key(row)} expenditure`).toBe(true);
          compared++;
        }
      }
      expect(compared).toBe(608);
      expectVisualsRun(r);
    });
  });
});

// -----------------------------------------------------------------------------

describe('template persediaan', () => {
  describe('mutasi sintetis (masuk/keluar) dengan stok awal, barang, gudang', () => {
    let r: Run;
    beforeAll(async () => {
      r = await run(
        'inventory',
        ['datasets/sintetis/persediaan/mutasi.csv', 'datasets/sintetis/persediaan/stok_awal.csv', 'datasets/sintetis/persediaan/barang.csv', 'datasets/sintetis/persediaan/gudang.csv'],
        'id',
      );
    }, 120_000);

    it('semua tabel dipetakan; mutasi bersih dibentuk dari masuk − keluar', () => {
      expect(r.validation.ok).toBe(true);
      expect(codes(r.validation.warnings)).toEqual(['derived:movement.net']);
      expect(r.applied.skipped).toEqual([]);
    });

    it('stok akhir per barang dan gudang, dan per bulan, sama dengan stok awal + kumulatif mutasi', () => {
      const m = r.raw('mutasi.csv');
      const s = r.raw('stok_awal.csv');
      const expected = r.db.run(
        `SELECT b.nama_barang, g.nama_gudang, coalesce(sa.jumlah, 0) + coalesce(mu.net, 0)
         FROM (SELECT kode_barang, kode_gudang, sum(masuk - keluar) AS net FROM ${m} GROUP BY ALL) mu
         FULL JOIN ${s} sa USING (kode_barang, kode_gudang)
         JOIN ${r.raw('barang.csv')} b USING (kode_barang) JOIN ${r.raw('gudang.csv')} g USING (kode_gudang) ORDER BY 1, 2`,
      ).rows;
      const got = r
        .rows('closing', [['item', 'name'], ['warehouse', 'name']])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
      expect(got.map(([a, b, v]) => [a, b, Number(v)])).toEqual(expected.map(([a, b, v]) => [a, b, Number(v)]));
      for (const [, , v] of got) expect(Number(v)).toBeGreaterThanOrEqual(0);
      // Per bulan: stok awal total + mutasi sampai akhir bulan.
      const opening = Number(r.db.run(`SELECT sum(jumlah) FROM ${s}`).rows[0]![0]);
      const monthly = r.db.run(`SELECT strftime(tanggal, '%Y-%m') AS ym, sum(masuk - keluar) FROM ${m} GROUP BY 1 ORDER BY 1`).rows;
      let cum = opening;
      const expectedMonthly = monthly.map(([ym, v]) => [ym, (cum += Number(v))]);
      const gotMonthly = r.rows('closing', [['calendar', 'yearMonth']]).map(([ym, v]) => [ym, Number(v)]);
      expect(gotMonthly.sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(expectedMonthly);
      expectVisualsRun(r);
    });
  });

  describe('neraca stok minyak mingguan AS (EIA): jumlah bertanda, tanpa gudang', () => {
    let r: Run;
    beforeAll(async () => {
      r = await run(
        'inventory',
        ['datasets/terbuka/persediaan-minyak-eia/weekly_flows.csv', 'datasets/terbuka/persediaan-minyak-eia/opening_stocks.csv', 'datasets/terbuka/persediaan-minyak-eia/products.csv'],
        'en',
      );
    }, 120_000);

    it('masuk/keluar dibentuk dari jumlah bertanda; gudang tidak dipakai', () => {
      expect(r.validation.ok).toBe(true);
      expect(r.mapping.tables.movement!.columns.net!.userColumn).toBe('volume_kbbl');
      expect(r.mapping.tables.opening!.columns.quantity!.userColumn).toBe('stocks_kbbl');
      expect(r.mapping.tables.item!.source).toEqual({ kind: 'table', userTableId: 'products.csv' });
      expect(r.mapping.tables.warehouse!.source).toEqual({ kind: 'none' });
      expect(skippedNames(r)).toEqual(['measure:Movement Value', 'visual:Closing Stock by Warehouse', 'visual:slicer']);
    });

    it('stok akhir setiap produk setiap minggu sama dengan stok mingguan yang dilaporkan EIA', async () => {
      const stocks = await importCsvLikeApp(r.db, 'datasets/terbuka/persediaan-minyak-eia/weekly_stocks.csv', r.applied.tables, 'stocks');
      const reported = r.db.run(`SELECT product_code, CAST(week_ending AS VARCHAR), ending_stocks_kbbl FROM ${quoteIdent(stocks.sqlName)}`).rows;
      expect(reported).toHaveLength(520);
      const got = new Map(r.rows('closing', [['item', 'code'], ['calendar', 'date']]).map(([p, d, v]) => [`${String(p)}|${String(d).slice(0, 10)}`, Number(v)]));
      for (const [p, d, v] of reported) expect(got.get(`${String(p)}|${String(d)}`), `${String(p)} ${String(d)}`).toBe(Number(v));
      expectVisualsRun(r);
    });
  });
});
