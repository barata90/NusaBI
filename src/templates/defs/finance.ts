import type { TemplateColumn, TemplateDef } from '../types';
import { cal, col, msr, t2, visual } from './helpers';

/**
 * Template keuangan: realisasi pendapatan dan beban per akun dan unit, dengan anggaran opsional. Data dapat
 * berupa jurnal (debit/kredit) atau satu kolom nilai; tanggal dapat dibentuk dari tahun (dan bulan). Jenis
 * akun (Pendapatan/Beban) diambil dari kolom kategori di tabel akun lewat pemetaan nilai.
 */

const ACCOUNT_CODE = ['kodeakun', 'akun', 'account', 'accountcode', 'accountno', 'accountid', 'coa', 'kodeperkiraan', 'perkiraan', 'koderekening', 'rekening', 'indicatorcode', 'kodeindikator', 'glaccount'];
const UNIT_CODE = ['kodeunit', 'unit', 'unitkerja', 'satker', 'opd', 'skpd', 'cabang', 'branch', 'departemen', 'department', 'divisi', 'division', 'costcenter', 'region', 'wilayah', 'daerah', 'pemda', 'provinsi'];

/** Kolom tanggal/tahun/bulan yang dipakai tabel transaksi dan anggaran. */
function periodColumns(what: string): TemplateColumn[] {
  return [
    {
      id: 'date',
      name: t2('Tanggal', 'Date'),
      type: 'date',
      required: true,
      description: t2(`Tanggal ${what}; dapat dibentuk dari tahun dan bulan.`, `Date of the ${what === 'transaksi' ? 'transaction' : 'budget'}; can be built from year and month.`),
      synonyms: ['tanggal', 'tgl', 'date', 'postingdate', 'tanggaltransaksi', 'tanggaljurnal', 'transactiondate', 'periode', 'period'],
      derive: [
        { needs: ['year', 'month'], expression: 'DATE({year}, {month}, 1)', label: t2('tanggal 1 dari tahun dan bulan', 'first day of year and month') },
        { needs: ['year'], expression: 'DATE({year}, 1, 1)', label: t2('1 Januari tahun tersebut', 'January 1 of the year') },
      ],
    },
    {
      id: 'year',
      name: t2('Tahun', 'Year'),
      type: 'number',
      description: t2('Tahun (bila tidak ada kolom tanggal).', 'Year (when there is no date column).'),
      synonyms: ['tahun', 'year', 'tahunanggaran', 'fiscalyear', 'fy', 'ta'],
    },
    {
      id: 'month',
      name: t2('Bulan', 'Month'),
      type: 'number',
      description: t2('Nomor bulan 1–12 (bila tidak ada kolom tanggal).', 'Month number 1–12 (when there is no date column).'),
      synonyms: ['bulan', 'month', 'bln', 'periodebulan'],
    },
  ];
}

export const FINANCE_TEMPLATE: TemplateDef = {
  id: 'finance',
  name: t2('Keuangan', 'Finance'),
  description: t2(
    'Pendapatan, beban, dan surplus per akun dan unit, serta realisasi terhadap anggaran bila tersedia.',
    'Revenue, expenses, and surplus by account and unit, plus actuals against budget when available.',
  ),
  icon: 'vWaterfall',
  currency: 'IDR',
  demo: {
    label: t2('Realisasi APBD 34 provinsi (INDO-DAPOER), 2012–2020', 'Provincial budget actuals, 34 provinces (INDO-DAPOER), 2012–2020'),
    files: ['datasets/terbuka/keuangan-daerah-world-bank/realisasi_apbd.csv', 'datasets/terbuka/keuangan-daerah-world-bank/indicators.csv'],
  },
  tables: [
    {
      id: 'ledger',
      name: t2('Transaksi', 'Transactions'),
      role: 'fact',
      required: true,
      description: t2('Realisasi per akun: baris jurnal (debit/kredit) atau nilai per akun per periode.', 'Actuals per account: journal lines (debit/credit) or an amount per account per period.'),
      synonyms: ['transaksi', 'jurnal', 'journal', 'ledger', 'generalledger', 'bukubesar', 'realisasi', 'apbd', 'keuangan', 'finance', 'transactions', 'actuals'],
      columns: [
        ...periodColumns('transaksi'),
        {
          id: 'account',
          name: t2('Kode Akun', 'Account Code'),
          type: 'text',
          required: true,
          hidden: true,
          description: t2('Kode akun/rekening.', 'Account code.'),
          synonyms: ACCOUNT_CODE,
        },
        {
          id: 'unit',
          name: t2('Kode Unit', 'Unit Code'),
          type: 'text',
          hidden: true,
          description: t2('Unit kerja, cabang, atau daerah.', 'Business unit, branch, or region.'),
          synonyms: UNIT_CODE,
        },
        {
          id: 'amount',
          name: t2('Nilai', 'Amount'),
          type: 'number',
          required: true,
          description: t2('Nilai realisasi (positif untuk pendapatan dan beban); dapat dibentuk dari debit − kredit.', 'Actual amount (positive for revenue and expenses); can be built from debit − credit.'),
          synonyms: ['nilai', 'amount', 'value', 'valueidr', 'jumlah', 'realisasi', 'nominal', 'saldo', 'total'],
          derive: [{ needs: ['debit', 'credit'], expression: '{debit} - {credit}', label: t2('debit − kredit', 'debit − credit') }],
        },
        {
          id: 'debit',
          name: t2('Debit', 'Debit'),
          type: 'number',
          description: t2('Nilai debit (data jurnal).', 'Debit amount (journal data).'),
          synonyms: ['debit', 'debet', 'dr', 'debitamount'],
        },
        {
          id: 'credit',
          name: t2('Kredit', 'Credit'),
          type: 'number',
          description: t2('Nilai kredit (data jurnal).', 'Credit amount (journal data).'),
          synonyms: ['kredit', 'credit', 'cr', 'creditamount'],
        },
      ],
    },
    {
      id: 'budget',
      name: t2('Anggaran', 'Budget'),
      role: 'fact',
      description: t2('Anggaran per akun (dan unit) per periode.', 'Budget per account (and unit) per period.'),
      synonyms: ['anggaran', 'budget', 'budgets', 'pagu', 'rencana', 'plan', 'rkap', 'rka'],
      columns: [
        ...periodColumns('anggaran'),
        {
          id: 'account',
          name: t2('Kode Akun', 'Account Code'),
          type: 'text',
          required: true,
          hidden: true,
          description: t2('Kode akun/rekening.', 'Account code.'),
          synonyms: ACCOUNT_CODE,
        },
        {
          id: 'unit',
          name: t2('Kode Unit', 'Unit Code'),
          type: 'text',
          hidden: true,
          description: t2('Unit kerja, cabang, atau daerah.', 'Business unit, branch, or region.'),
          synonyms: UNIT_CODE,
        },
        {
          id: 'amount',
          name: t2('Nilai Anggaran', 'Budget Amount'),
          type: 'number',
          required: true,
          description: t2('Nilai anggaran.', 'Budget amount.'),
          synonyms: ['anggaran', 'nilaianggaran', 'budget', 'budgetamount', 'pagu', 'target', 'rencana', 'plan', 'nilai', 'amount'],
        },
      ],
    },
    {
      id: 'account',
      name: t2('Akun', 'Accounts'),
      role: 'dimension',
      required: true,
      key: 'code',
      description: t2('Daftar akun dengan kolom jenis/kelompok akun.', 'Chart of accounts with an account type/group column.'),
      synonyms: ['akun', 'account', 'accounts', 'coa', 'chartofaccounts', 'perkiraan', 'rekening', 'indikator', 'indicator', 'indicators'],
      columns: [
        {
          id: 'code',
          name: t2('Kode Akun', 'Account Code'),
          type: 'text',
          required: true,
          description: t2('Kode unik akun.', 'Unique account code.'),
          synonyms: ACCOUNT_CODE,
        },
        {
          id: 'name',
          name: t2('Nama Akun', 'Account Name'),
          type: 'text',
          description: t2('Nama akun.', 'Account name.'),
          synonyms: ['namaakun', 'nama', 'accountname', 'name', 'indicatorname', 'namaindikator', 'namarekening', 'namaperkiraan', 'uraian', 'deskripsi', 'description'],
          derive: [{ needs: ['code'], expression: '{code}', label: t2('sama dengan kode akun', 'same as account code') }],
        },
        {
          id: 'type',
          name: t2('Jenis Akun', 'Account Type'),
          type: 'text',
          required: true,
          description: t2('Pendapatan atau beban, dipetakan dari nilai kolom kelompok/kategori akun.', 'Revenue or expense, mapped from the values of the account group/category column.'),
          synonyms: ['kelompok', 'jenis', 'jenisakun', 'type', 'accounttype', 'kategori', 'category', 'klasifikasi', 'group', 'tipe', 'class'],
          categories: [
            { id: 'revenue', label: t2('Pendapatan', 'Revenue'), synonyms: ['pendapatan', 'revenue', 'revenues', 'income', 'penerimaan', 'penjualan', 'sales'] },
            {
              id: 'expense',
              label: t2('Beban', 'Expense'),
              synonyms: ['beban', 'biaya', 'belanja', 'expense', 'expenses', 'expenditure', 'expenditures', 'cost', 'costs', 'hpp', 'cogs', 'pengeluaran'],
            },
          ],
        },
      ],
    },
    {
      id: 'unit',
      name: t2('Unit', 'Units'),
      role: 'dimension',
      key: 'code',
      fromFact: { table: 'ledger', factKey: 'unit' },
      description: t2('Satu baris per unit kerja, cabang, atau daerah.', 'One row per business unit, branch, or region.'),
      synonyms: ['unit', 'units', 'unitkerja', 'cabang', 'branch', 'branches', 'satker', 'opd', 'skpd', 'departemen', 'department', 'divisi'],
      columns: [
        {
          id: 'code',
          name: t2('Kode Unit', 'Unit Code'),
          type: 'text',
          required: true,
          description: t2('Kode unik unit.', 'Unique unit code.'),
          synonyms: ['kodeunit', 'unitid', 'unitcode', 'kodecabang', 'branchid', 'kodesatker', 'unit'],
        },
        {
          id: 'name',
          name: t2('Nama Unit', 'Unit Name'),
          type: 'text',
          description: t2('Nama unit.', 'Unit name.'),
          synonyms: ['namaunit', 'nama', 'unitname', 'name', 'namacabang', 'branchname', 'namasatker'],
          derive: [{ needs: ['code'], expression: '{code}', label: t2('sama dengan kode unit', 'same as unit code') }],
        },
        {
          id: 'city',
          name: t2('Kota', 'City'),
          type: 'text',
          description: t2('Kota lokasi unit.', 'City of the unit.'),
          synonyms: ['kota', 'city', 'lokasi', 'location'],
        },
      ],
    },
  ],
  relationships: [
    { from: { table: 'ledger', column: 'account' }, to: { table: 'account', column: 'code' } },
    { from: { table: 'ledger', column: 'unit' }, to: { table: 'unit', column: 'code' } },
    { from: { table: 'budget', column: 'account' }, to: { table: 'account', column: 'code' } },
    { from: { table: 'budget', column: 'unit' }, to: { table: 'unit', column: 'code' } },
  ],
  calendar: {
    table: 'ledger',
    column: 'date',
    dateColumns: [
      { table: 'ledger', column: 'date' },
      { table: 'budget', column: 'date' },
    ],
  },
  measures: [
    {
      id: 'revenue',
      name: t2('Pendapatan', 'Revenue'),
      table: 'ledger',
      variants: [
        { expression: 'CALCULATE(SUM({c:ledger.credit}) - SUM({c:ledger.debit}), {c:account.type} = {s:revenue})' },
        { expression: 'CALCULATE(SUM({c:ledger.amount}), {c:account.type} = {s:revenue})' },
      ],
      format: { kind: 'currency', compact: true },
      description: t2('Akun berjenis Pendapatan (kredit − debit untuk data jurnal).', 'Accounts of type Revenue (credit − debit for journal data).'),
    },
    {
      id: 'expense',
      name: t2('Beban', 'Expenses'),
      table: 'ledger',
      variants: [
        { expression: 'CALCULATE(SUM({c:ledger.debit}) - SUM({c:ledger.credit}), {c:account.type} = {s:expense})' },
        { expression: 'CALCULATE(SUM({c:ledger.amount}), {c:account.type} = {s:expense})' },
      ],
      format: { kind: 'currency', compact: true },
      description: t2('Akun berjenis Beban (debit − kredit untuk data jurnal).', 'Accounts of type Expense (debit − credit for journal data).'),
    },
    {
      id: 'surplus',
      name: t2('Surplus (Defisit)', 'Surplus (Deficit)'),
      table: 'ledger',
      variants: [{ expression: '{m:revenue} - {m:expense}' }],
      format: { kind: 'currency', compact: true },
      description: t2('Pendapatan dikurangi beban; untuk perusahaan setara laba (rugi) dari akun yang dipetakan.', 'Revenue minus expenses; for companies, the profit (loss) of the mapped accounts.'),
    },
    {
      id: 'margin',
      name: t2('Margin Surplus', 'Surplus Margin'),
      table: 'ledger',
      variants: [{ expression: 'DIVIDE({m:surplus}, {m:revenue})' }],
      format: { kind: 'percent', decimals: 1 },
    },
    {
      id: 'revenueLy',
      name: t2('Pendapatan Tahun Lalu', 'Revenue Last Year'),
      table: 'ledger',
      variants: [{ expression: 'CALCULATE({m:revenue}, SAMEPERIODLASTYEAR({c:calendar.date}))' }],
      format: { kind: 'currency', compact: true },
    },
    {
      id: 'revenueGrowth',
      name: t2('Pertumbuhan Pendapatan YoY', 'Revenue Growth YoY'),
      table: 'ledger',
      variants: [{ expression: 'DIVIDE({m:revenue} - {m:revenueLy}, {m:revenueLy})' }],
      format: { kind: 'percent', decimals: 1 },
    },
    {
      id: 'budgetRevenue',
      name: t2('Anggaran Pendapatan', 'Revenue Budget'),
      table: 'budget',
      variants: [{ expression: 'CALCULATE(SUM({c:budget.amount}), {c:account.type} = {s:revenue})' }],
      format: { kind: 'currency', compact: true },
    },
    {
      id: 'budgetExpense',
      name: t2('Anggaran Beban', 'Expense Budget'),
      table: 'budget',
      variants: [{ expression: 'CALCULATE(SUM({c:budget.amount}), {c:account.type} = {s:expense})' }],
      format: { kind: 'currency', compact: true },
    },
    {
      id: 'revenueAchievement',
      name: t2('Capaian Pendapatan', 'Revenue Achievement'),
      table: 'budget',
      variants: [{ expression: 'DIVIDE({m:revenue}, {m:budgetRevenue})' }],
      format: { kind: 'percent', decimals: 1 },
      description: t2('Pendapatan dibagi anggaran pendapatan.', 'Revenue divided by revenue budget.'),
    },
    {
      id: 'expenseAbsorption',
      name: t2('Serapan Anggaran Beban', 'Expense Budget Utilization'),
      table: 'budget',
      variants: [{ expression: 'DIVIDE({m:expense}, {m:budgetExpense})' }],
      format: { kind: 'percent', decimals: 1 },
      description: t2('Beban dibagi anggaran beban.', 'Expenses divided by expense budget.'),
    },
  ],
  pages: [
    {
      id: 'overview',
      name: t2('Ringkasan Keuangan', 'Financial Overview'),
      visuals: [
        visual('year', 'slicer', [0, 0, 4, 4], { field: [cal.year] }, undefined, { slicerMode: 'dropdown' }),
        visual('cardRevenue', 'card', [4, 0, 5, 4], { values: [msr('revenue')] }),
        visual('cardExpense', 'card', [9, 0, 5, 4], { values: [msr('expense')] }),
        visual('cardSurplus', 'card', [14, 0, 5, 4], { values: [msr('surplus')] }),
        visual('cardMargin', 'card', [19, 0, 5, 4], { values: [msr('margin')] }),
        visual(
          'trend',
          'column',
          [0, 4, 14, 10],
          { axis: [cal.year, cal.monthName], values: [msr('revenue'), msr('expense')] },
          t2('Pendapatan dan Beban per Periode', 'Revenue and Expenses by Period'),
          { sort: 'axisAsc' },
        ),
        visual('surplusByUnit', 'bar', [14, 4, 10, 10], { axis: [col('unit', 'name')], values: [msr('surplus')] }, t2('Surplus per Unit', 'Surplus by Unit'), {
          maxCategories: 40,
        }),
        visual('revenueByAccount', 'bar', [0, 14, 12, 10], { axis: [col('account', 'name')], values: [msr('revenue')] }, t2('Pendapatan per Akun', 'Revenue by Account'), {
          maxCategories: 15,
          dataLabels: true,
        }),
        visual('expenseByAccount', 'bar', [12, 14, 12, 10], { axis: [col('account', 'name')], values: [msr('expense')] }, t2('Beban per Akun', 'Expenses by Account'), {
          maxCategories: 15,
          dataLabels: true,
        }),
      ],
    },
    {
      id: 'accounts',
      name: t2('Rincian Akun', 'Account Detail'),
      visuals: [
        visual('unit', 'slicer', [0, 0, 5, 12], { field: [col('unit', 'name')] }),
        visual(
          'accountTable',
          'table',
          [5, 0, 19, 12],
          { columns: [col('account', 'type'), col('account', 'name')], values: [msr('revenue'), msr('expense'), msr('revenueGrowth')] },
          t2('Realisasi per Akun', 'Actuals by Account'),
        ),
        visual('byUnit', 'column', [0, 12, 24, 10], { axis: [col('unit', 'name')], values: [msr('revenue'), msr('expense')] }, t2('Pendapatan dan Beban per Unit', 'Revenue and Expenses by Unit'), {
          sort: 'valueDesc',
        }),
      ],
    },
    {
      id: 'budget',
      name: t2('Anggaran', 'Budget'),
      requires: ['budget'],
      visuals: [
        visual('year', 'slicer', [0, 0, 4, 6], { field: [cal.year] }, undefined, { slicerMode: 'dropdown' }),
        visual('kpiRevenue', 'kpi', [4, 0, 10, 6], { values: [msr('revenue')], target: [msr('budgetRevenue')] }, t2('Pendapatan terhadap Anggaran', 'Revenue against Budget')),
        visual('kpiExpense', 'kpi', [14, 0, 10, 6], { values: [msr('expense')], target: [msr('budgetExpense')] }, t2('Beban terhadap Anggaran', 'Expenses against Budget')),
        visual(
          'expenseByUnit',
          'column',
          [0, 6, 12, 10],
          { axis: [col('unit', 'name')], values: [msr('expense'), msr('budgetExpense')] },
          t2('Beban dan Anggaran per Unit', 'Expenses and Budget by Unit'),
        ),
        visual(
          'absorption',
          'table',
          [12, 6, 12, 10],
          { columns: [col('account', 'name')], values: [msr('budgetExpense'), msr('expense'), msr('expenseAbsorption')] },
          t2('Serapan Anggaran per Akun', 'Budget Utilization by Account'),
        ),
      ],
    },
  ],
};
