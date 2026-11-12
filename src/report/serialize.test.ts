import { describe, expect, it } from 'vitest';
import { MODEL } from '../test/fixtures';
import {
  REPORT_FORMAT,
  REPORT_VERSION,
  ReportFormatError,
  decodeTableData,
  encodeTableData,
  parseReportText,
  safeFileName,
  type ReportFile,
} from './serialize';

function sample(): ReportFile {
  return {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    app: 'NusaBI test',
    savedAt: '2026-01-01T00:00:00Z',
    name: 'Uji',
    model: structuredClone(MODEL),
    report: {
      theme: { mode: 'light', paletteId: 'standar' },
      pages: [
        {
          id: 'p1',
          name: 'Halaman 1',
          visuals: [
            {
              id: 'v1',
              type: 'column',
              layout: { x: 0, y: 0, w: 12, h: 8 },
              fields: { axis: [{ kind: 'column', tableId: 'toko', column: 'kota' }], values: [{ kind: 'measure', measureId: 'm_sales' }] },
              options: { stacking: 'clustered' },
            },
          ],
        },
      ],
    },
  };
}

function reasonOf(text: string): string {
  try {
    parseReportText(text);
  } catch (e) {
    if (e instanceof ReportFormatError) return e.reason;
    throw e;
  }
  return '';
}

describe('format laporan .nusabi.json', () => {
  it('round-trip tanpa kehilangan isi', () => {
    const file = sample();
    expect(parseReportText(JSON.stringify(file))).toEqual(file);
  });

  it('menolak file yang bukan laporan NusaBI', () => {
    expect(reasonOf('{"a":1}')).toContain('$.format');
    expect(reasonOf('bukan json')).toContain('JSON');
  });

  it('menunjuk jalur properti yang salah', () => {
    const bad = sample() as unknown as { model: { tables: Array<{ name: unknown }> } };
    bad.model.tables[1]!.name = 42;
    expect(reasonOf(JSON.stringify(bad))).toBe('$.model.tables[1].name: expected string');
  });

  it('menolak nama tabel SQL yang tidak aman', () => {
    const bad = sample();
    bad.model.tables[0]!.sqlName = 'x"; DROP TABLE y; --';
    expect(reasonOf(JSON.stringify(bad))).toContain('invalid identifier');
  });

  it('menolak jenis visual tidak dikenal', () => {
    const bad = sample() as unknown as { report: { pages: Array<{ visuals: Array<{ type: string }> }> } };
    bad.report.pages[0]!.visuals[0]!.type = 'radar';
    expect(reasonOf(JSON.stringify(bad))).toContain('unknown visual type');
  });

  it('versi format lebih baru dilaporkan khusus', () => {
    const newer = { ...sample(), version: REPORT_VERSION + 1 };
    try {
      parseReportText(JSON.stringify(newer));
      throw new Error('tidak gagal');
    } catch (e) {
      expect(e).toBeInstanceOf(ReportFormatError);
      expect((e as ReportFormatError).newerVersion).toBe(REPORT_VERSION + 1);
    }
  });

  it('data tertanam dikompresi dan dapat dibaca kembali', async () => {
    const bytes = new Uint8Array(10_000).map((_, i) => i % 7);
    const enc = await encodeTableData(bytes, 10);
    expect(enc.payload.length).toBeLessThan(bytes.length);
    expect(await decodeTableData(enc)).toEqual(bytes);
  });

  it('nama file aman dan berekstensi .nusabi.json', () => {
    expect(safeFileName('Laporan: Q1/2024')).toBe('Laporan- Q1-2024.nusabi.json');
    expect(safeFileName('a.nusabi.json')).toBe('a.nusabi.json');
  });
});

describe('simpan data besar tanpa memblokir antarmuka (T29)', () => {
  it('base64 bertahap sama dengan base64 sekaligus, termasuk potongan yang tidak habis dibagi 3', async () => {
    const { bytesToBase64, bytesToBase64Async } = await import('./serialize');
    const bytes = new Uint8Array(10_007).map((_, i) => (i * 37) % 256);
    expect(await bytesToBase64Async(bytes, 3 * 1000)).toBe(bytesToBase64(bytes));
    expect(await bytesToBase64Async(new Uint8Array(0))).toBe('');
  });

  it('isi Blob laporan sama persis dengan JSON.stringify berkas', async () => {
    const { reportFileBlob } = await import('./serialize');
    const file = {
      format: 'nusabi-report',
      version: 8,
      name: 'Uji "kutip"',
      model: { tables: [], relationships: [], measures: [] },
      report: { pages: [] },
      data: { t1: { encoding: 'arrow-ipc-stream+gzip+base64', rows: 3, payload: 'QUJD+/==' }, 't"2': { encoding: 'arrow-ipc-stream+gzip+base64', rows: 0, payload: '' } },
    } as unknown as Parameters<typeof reportFileBlob>[0];
    expect(await reportFileBlob(file).text()).toBe(JSON.stringify(file));
    const { data: _data, ...noData } = file;
    expect(await reportFileBlob(noData as typeof file).text()).toBe(JSON.stringify(noData));
  });
});
