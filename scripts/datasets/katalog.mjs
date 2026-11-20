#!/usr/bin/env node
/**
 * Menyusun datasets/katalog.json dari meta.json setiap dataset (sintetis dan terbuka) ditambah
 * dataset riwayat yang sudah ada di repo (laporan contoh, data uji impor, data uji lapangan).
 * Jalankan: npm run datasets:katalog (otomatis sesudah datasets:sintetis dan datasets:unduh).
 *
 * Katalog dibaca `src/test/datasets.test.ts`, yang mengimpor setiap CSV dataset sintetis dan terbuka
 * dengan jalur impor aplikasi dan mencocokkan jumlah baris, nama kolom, dan tipe kolomnya.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATASETS, ROOT } from './bersama.mjs';

/** Dataset riwayat: berkas tetap di tempat asalnya (dipakai aplikasi dan test), hanya dirujuk. */
const RIWAYAT = [
  {
    id: 'nusamart-penjualan',
    judul: 'Penjualan jaringan toko fiktif NusaMart dan laporan contoh',
    bidang: 'Ritel',
    jenis: 'riwayat',
    fase: 'Fase 1 sampai Sub-fase 3A (laporan contoh aplikasi)',
    lisensi: 'CC0 1.0 (data sintetis NusaBI)',
    dibangkitkan: 'npm run samples',
    berkas: [
      'samples/penjualan.csv',
      'samples/produk.csv',
      'samples/toko.csv',
      'samples/toko_mentah.csv',
      'samples/kalender.csv',
      'samples/target.csv',
      'samples/target_bulanan.csv',
      'samples/wilayah-sederhana.geojson',
      'samples/contoh-penjualan.nusabi.json',
    ],
  },
  {
    id: 'impor-tiga-format',
    judul: 'Berkas kecil Excel, JSON, dan Parquet untuk uji impor',
    bidang: 'Uji impor',
    jenis: 'riwayat',
    fase: 'Sub-fase 2E (impor di build produksi)',
    lisensi: 'CC0 1.0 (data sintetis NusaBI)',
    dibangkitkan: 'python3 e2e/data/bangkit.py',
    berkas: ['e2e/data/impor-kecil.xlsx', 'e2e/data/impor-kecil.json', 'e2e/data/impor-kecil.parquet'],
  },
  {
    id: 'uji-lapangan',
    judul: 'Data uji lapangan: format Indonesia, data kotor, ID panjang, model relasi, dan oracle',
    bidang: 'Uji kualitas data',
    jenis: 'riwayat',
    fase: 'Uji lapangan dan Sub-fase 2E',
    lisensi: 'CC0 1.0 (data sintetis NusaBI)',
    dibangkitkan: 'python3 scripts/uji-lapangan/bangkit_data.py dan bangkit_model.py',
    berkas: readdirSync(join(ROOT, 'e2e/uji-lapangan/data'))
      .sort()
      .map((f) => `e2e/uji-lapangan/data/${f}`),
  },
];

function metas(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (!statSync(path).isDirectory()) continue;
    try {
      out.push(JSON.parse(readFileSync(join(path, 'meta.json'), 'utf8')));
    } catch {
      // folder tanpa meta.json dilewati
    }
  }
  return out;
}

const katalog = {
  keterangan: 'Katalog dataset demo NusaBI. Dibuat oleh scripts/datasets/katalog.mjs; jangan diubah manual.',
  dataset: [
    ...RIWAYAT.map((d) => ({ ...d, berkas: d.berkas.map((b) => ({ berkas: b, ukuran_byte: statSync(join(ROOT, b)).size })) })),
    ...metas(join(DATASETS, 'sintetis')),
    ...metas(join(DATASETS, 'terbuka')),
  ],
};
writeFileSync(join(DATASETS, 'katalog.json'), JSON.stringify(katalog, null, 2) + '\n');
const total = katalog.dataset.flatMap((d) => d.berkas).reduce((s, b) => s + b.ukuran_byte, 0);
console.log(`katalog: ${katalog.dataset.length} dataset, ${katalog.dataset.flatMap((d) => d.berkas).length} berkas, ${(total / 1024 / 1024).toFixed(1)} MB`);
