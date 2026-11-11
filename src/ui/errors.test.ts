import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { formatNumber } from '../visuals/format';
import { describeEngineError, describeImportDetail, describeReportReason } from './errors';

const RAW = /LINE \d+:|WHERE \(|read_csv|Unexpected (token|end)|at JSON|Doesn't look like|footer != PAR1|Invalid Input Error|Failed to fetch|expected (object|")|position \d+/i;

describe('galat mesin dan berkas tanpa pesan mentah (T22, T31)', () => {
  it('galat DuckDB diterjemahkan dan potongan SQL dibuang', () => {
    const date = describeEngineError('Conversion Error: invalid date field format: "kemarin", expected format is (YYYY-MM-DD)\n\nLINE 5: WHERE (t1."Tanggal" > \'kemarin\')\n ^', t)!;
    expect(date).toContain('"kemarin"');
    expect(date).not.toMatch(RAW);
    expect(describeEngineError('Out of Range Error: cannot take square root of a negative number', t)).toMatch(/akar/);
    expect(describeEngineError('Binder Error: Table "t1" does not have a column named "kode_produk" LINE 4: LEFT JOIN', t)).toMatch(/kode_produk/);
    expect(describeEngineError('Galat aplikasi biasa', t)).toBeNull();
  });

  it('berkas rusak: JSON, Excel, Parquet, dan CSV yang bukan teks', () => {
    const cases = [
      'Unexpected end of JSON input',
      "Doesn't look like an `.xlsx` file",
      'parquet file invalid (footer != PAR1)',
      'Invalid Input Error: Error when sniffing file "nusabi_x.csv". It was not possible to automatically detect the CSV parsing dialect',
    ];
    const out = cases.map((c) => describeImportDetail(c, t));
    expect(out).toEqual([t('import.badJson'), t('import.badExcel'), t('import.badParquet'), t('import.badCsv')]);
    for (const o of out) expect(o).not.toMatch(RAW);
  });

  it('laporan tidak valid: JSON terpotong, struktur, dan data tertanam rusak', () => {
    expect(describeReportReason('JSON: Unterminated string in JSON at position 38419', t)).toBe(t('open.badJson'));
    expect(describeReportReason('$.format: expected "nusabi-report"', t)).toBe(t('open.badStructure', { path: '$.format' }));
    expect(describeReportReason('Failed to fetch', t)).toBe(t('open.badData'));
    expect(describeReportReason('incorrect header check', t)).toBe(t('open.badData'));
  });
});

describe('nilai sangat kecil tidak tampil nol (T23)', () => {
  it('format otomatis memakai digit bermakna atau notasi ilmiah', () => {
    expect(formatNumber(0.0000566351, 'id-ID')).toBe('0,00005664');
    expect(formatNumber(0.0000056635, 'id-ID')).toBe('0,000005664');
    expect(formatNumber(5.6635e-9, 'id-ID')).toBe('5,664E-9');
    expect(formatNumber(0.25, 'id-ID')).toBe('0,25');
    expect(formatNumber(0, 'id-ID')).toBe('0');
    expect(formatNumber(1234.567, 'id-ID')).toBe('1.234,57');
  });
});
