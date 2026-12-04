import type { TemplateDef } from '../types';
import { cal, col, msr, t2, visual } from './helpers';

/**
 * Template persediaan: mutasi stok (masuk/keluar atau jumlah bertanda) per barang dan gudang, dengan stok
 * awal opsional. Stok akhir pada suatu tanggal = stok awal + kumulatif mutasi bersih sampai tanggal itu
 * (DATESBETWEEN dari awal tabel tanggal). Stok awal tidak direlasikan ke tabel tanggal: nilainya dianggap
 * saldo sebelum mutasi pertama.
 */

const ITEM_CODE = ['kodebarang', 'idbarang', 'itemcode', 'itemid', 'sku', 'productcode', 'productid', 'kodeproduk', 'idproduk', 'materialcode', 'material', 'partno', 'partnumber'];
const WAREHOUSE_CODE = ['kodegudang', 'idgudang', 'gudang', 'warehouse', 'warehousecode', 'warehouseid', 'lokasi', 'location', 'site', 'plant'];

export const INVENTORY_TEMPLATE: TemplateDef = {
  id: 'inventory',
  name: t2('Persediaan', 'Inventory'),
  description: t2(
    'Stok akhir, barang masuk dan keluar per periode, barang, dan gudang dari data mutasi stok.',
    'Closing stock and stock in/out by period, item, and warehouse from stock movement data.',
  ),
  icon: 'vMatrix',
  currency: 'IDR',
  demo: {
    label: t2('Neraca stok minyak mingguan AS (EIA), 2023–2024', 'US weekly petroleum stock balance (EIA), 2023–2024'),
    files: [
      'datasets/terbuka/persediaan-minyak-eia/weekly_flows.csv',
      'datasets/terbuka/persediaan-minyak-eia/opening_stocks.csv',
      'datasets/terbuka/persediaan-minyak-eia/products.csv',
    ],
    currency: 'USD',
  },
  tables: [
    {
      id: 'movement',
      name: t2('Mutasi Stok', 'Stock Movements'),
      role: 'fact',
      required: true,
      description: t2('Satu baris per mutasi: masuk/keluar atau satu jumlah bertanda (positif masuk, negatif keluar).', 'One row per movement: in/out columns or one signed quantity (positive in, negative out).'),
      synonyms: ['mutasi', 'mutasistok', 'kartustok', 'movement', 'movements', 'stockmovement', 'stockmovements', 'flows', 'flow', 'inventorytransactions', 'transaksistok'],
      columns: [
        {
          id: 'date',
          name: t2('Tanggal', 'Date'),
          type: 'date',
          required: true,
          description: t2('Tanggal mutasi.', 'Movement date.'),
          synonyms: ['tanggal', 'tgl', 'date', 'tanggalmutasi', 'tanggaltransaksi', 'transactiondate', 'postingdate', 'weekending', 'periode', 'period'],
        },
        {
          id: 'item',
          name: t2('Kode Barang', 'Item Code'),
          type: 'text',
          required: true,
          hidden: true,
          description: t2('Kode barang.', 'Item code.'),
          synonyms: ITEM_CODE,
        },
        {
          id: 'warehouse',
          name: t2('Kode Gudang', 'Warehouse Code'),
          type: 'text',
          hidden: true,
          description: t2('Kode gudang atau lokasi.', 'Warehouse or location code.'),
          synonyms: WAREHOUSE_CODE,
        },
        {
          id: 'type',
          name: t2('Jenis Mutasi', 'Movement Type'),
          type: 'text',
          description: t2('Jenis mutasi (pembelian, penjualan, transfer, penyesuaian, …).', 'Movement type (purchase, sale, transfer, adjustment, …).'),
          synonyms: ['jenis', 'jenismutasi', 'type', 'movementtype', 'flow', 'transaksi', 'transactiontype', 'keterangan'],
        },
        {
          id: 'qtyIn',
          name: t2('Masuk', 'In'),
          type: 'number',
          description: t2('Jumlah masuk; dapat dibentuk dari jumlah bertanda.', 'Quantity in; can be built from a signed quantity.'),
          synonyms: ['masuk', 'in', 'qtyin', 'jumlahmasuk', 'receipt', 'receipts', 'received', 'penerimaan', 'inbound'],
          derive: [{ needs: ['net'], expression: 'IF({net} > 0, {net}, 0)', label: t2('bagian positif mutasi bersih', 'positive part of the net change') }],
        },
        {
          id: 'qtyOut',
          name: t2('Keluar', 'Out'),
          type: 'number',
          description: t2('Jumlah keluar (positif); dapat dibentuk dari jumlah bertanda.', 'Quantity out (positive); can be built from a signed quantity.'),
          synonyms: ['keluar', 'out', 'qtyout', 'jumlahkeluar', 'issue', 'issues', 'issued', 'pengeluaran', 'outbound', 'shipped'],
          derive: [{ needs: ['net'], expression: 'IF({net} < 0, -{net}, 0)', label: t2('bagian negatif mutasi bersih', 'negative part of the net change') }],
        },
        {
          id: 'net',
          name: t2('Mutasi Bersih', 'Net Change'),
          type: 'number',
          required: true,
          description: t2('Perubahan stok bertanda; dapat dibentuk dari masuk − keluar.', 'Signed stock change; can be built from in − out.'),
          synonyms: ['mutasibersih', 'netchange', 'net', 'jumlah', 'quantity', 'qty', 'volume', 'perubahan', 'change', 'mutasi'],
          derive: [{ needs: ['qtyIn', 'qtyOut'], expression: '{qtyIn} - {qtyOut}', label: t2('masuk − keluar', 'in − out') }],
        },
        {
          id: 'value',
          name: t2('Nilai Mutasi', 'Movement Value'),
          type: 'number',
          description: t2('Nilai uang mutasi.', 'Monetary value of the movement.'),
          synonyms: ['nilai', 'nilaimutasi', 'value', 'amount', 'cost', 'totalcost'],
        },
        {
          id: 'document',
          name: t2('No Dokumen', 'Document No'),
          type: 'text',
          description: t2('Nomor dokumen sumber.', 'Source document number.'),
          synonyms: ['nodokumen', 'nomordokumen', 'dokumen', 'document', 'documentno', 'docno', 'reference', 'referensi', 'nobukti', 'bukti'],
        },
      ],
    },
    {
      id: 'opening',
      name: t2('Stok Awal', 'Opening Stock'),
      role: 'fact',
      description: t2('Stok per barang (dan gudang) sebelum mutasi pertama.', 'Stock per item (and warehouse) before the first movement.'),
      synonyms: ['stokawal', 'saldoawal', 'opening', 'openingstock', 'openingstocks', 'openingbalance', 'beginninginventory', 'stockawal'],
      columns: [
        {
          id: 'item',
          name: t2('Kode Barang', 'Item Code'),
          type: 'text',
          required: true,
          hidden: true,
          description: t2('Kode barang.', 'Item code.'),
          synonyms: ITEM_CODE,
        },
        {
          id: 'warehouse',
          name: t2('Kode Gudang', 'Warehouse Code'),
          type: 'text',
          hidden: true,
          description: t2('Kode gudang atau lokasi.', 'Warehouse or location code.'),
          synonyms: WAREHOUSE_CODE,
        },
        {
          id: 'quantity',
          name: t2('Jumlah Stok Awal', 'Opening Quantity'),
          type: 'number',
          required: true,
          description: t2('Jumlah stok awal.', 'Opening quantity.'),
          synonyms: ['jumlah', 'jumlahstokawal', 'stokawal', 'stok', 'stock', 'stocks', 'qty', 'quantity', 'openingquantity', 'saldo', 'saldoawal', 'onhand'],
        },
      ],
    },
    {
      id: 'item',
      name: t2('Barang', 'Items'),
      role: 'dimension',
      key: 'code',
      fromFact: { table: 'movement', factKey: 'item' },
      description: t2('Satu baris per barang.', 'One row per item.'),
      synonyms: ['barang', 'masterbarang', 'item', 'items', 'produk', 'product', 'products', 'material', 'materials', 'sku'],
      columns: [
        {
          id: 'code',
          name: t2('Kode Barang', 'Item Code'),
          type: 'text',
          required: true,
          description: t2('Kode unik barang.', 'Unique item code.'),
          synonyms: ITEM_CODE,
        },
        {
          id: 'name',
          name: t2('Nama Barang', 'Item Name'),
          type: 'text',
          description: t2('Nama barang.', 'Item name.'),
          synonyms: ['namabarang', 'nama', 'itemname', 'name', 'product', 'productname', 'namaproduk', 'description', 'deskripsi', 'uraian'],
          derive: [{ needs: ['code'], expression: '{code}', label: t2('sama dengan kode barang', 'same as item code') }],
        },
        {
          id: 'category',
          name: t2('Kategori', 'Category'),
          type: 'text',
          description: t2('Kategori barang.', 'Item category.'),
          synonyms: ['kategori', 'category', 'kelompok', 'group', 'itemgroup', 'golongan'],
        },
        {
          id: 'uom',
          name: t2('Satuan', 'Unit of Measure'),
          type: 'text',
          description: t2('Satuan barang.', 'Unit of measure.'),
          synonyms: ['satuan', 'uom', 'unitofmeasure', 'unit'],
        },
      ],
    },
    {
      id: 'warehouse',
      name: t2('Gudang', 'Warehouses'),
      role: 'dimension',
      key: 'code',
      fromFact: { table: 'movement', factKey: 'warehouse' },
      description: t2('Satu baris per gudang atau lokasi.', 'One row per warehouse or location.'),
      synonyms: ['gudang', 'warehouse', 'warehouses', 'lokasi', 'location', 'locations', 'site', 'sites'],
      columns: [
        {
          id: 'code',
          name: t2('Kode Gudang', 'Warehouse Code'),
          type: 'text',
          required: true,
          description: t2('Kode unik gudang.', 'Unique warehouse code.'),
          synonyms: WAREHOUSE_CODE,
        },
        {
          id: 'name',
          name: t2('Nama Gudang', 'Warehouse Name'),
          type: 'text',
          description: t2('Nama gudang.', 'Warehouse name.'),
          synonyms: ['namagudang', 'nama', 'warehousename', 'name', 'namalokasi', 'locationname'],
          derive: [{ needs: ['code'], expression: '{code}', label: t2('sama dengan kode gudang', 'same as warehouse code') }],
        },
        {
          id: 'city',
          name: t2('Kota', 'City'),
          type: 'text',
          description: t2('Kota lokasi gudang.', 'City of the warehouse.'),
          synonyms: ['kota', 'city'],
        },
      ],
    },
  ],
  relationships: [
    { from: { table: 'movement', column: 'item' }, to: { table: 'item', column: 'code' } },
    { from: { table: 'movement', column: 'warehouse' }, to: { table: 'warehouse', column: 'code' } },
    { from: { table: 'opening', column: 'item' }, to: { table: 'item', column: 'code' } },
    { from: { table: 'opening', column: 'warehouse' }, to: { table: 'warehouse', column: 'code' } },
  ],
  calendar: { table: 'movement', column: 'date', dateColumns: [{ table: 'movement', column: 'date' }] },
  measures: [
    {
      id: 'opening',
      name: t2('Stok Awal', 'Opening Stock'),
      table: 'opening',
      variants: [{ expression: 'SUM({c:opening.quantity})' }],
      format: { kind: 'number', decimals: 0 },
    },
    {
      id: 'qtyIn',
      name: t2('Barang Masuk', 'Stock In'),
      table: 'movement',
      variants: [{ expression: 'SUM({c:movement.qtyIn})' }],
      format: { kind: 'number', decimals: 0 },
    },
    {
      id: 'qtyOut',
      name: t2('Barang Keluar', 'Stock Out'),
      table: 'movement',
      variants: [{ expression: 'SUM({c:movement.qtyOut})' }],
      format: { kind: 'number', decimals: 0 },
    },
    {
      id: 'net',
      name: t2('Mutasi Bersih', 'Net Change'),
      table: 'movement',
      variants: [{ expression: 'SUM({c:movement.net})' }],
      format: { kind: 'number', decimals: 0 },
    },
    {
      id: 'closing',
      name: t2('Stok Akhir', 'Closing Stock'),
      table: 'movement',
      variants: [
        { expression: '{m:opening} + CALCULATE({m:net}, DATESBETWEEN({c:calendar.date}, BLANK(), MAX({c:calendar.date})))' },
        { expression: 'CALCULATE({m:net}, DATESBETWEEN({c:calendar.date}, BLANK(), MAX({c:calendar.date})))' },
      ],
      format: { kind: 'number', decimals: 0 },
      description: t2(
        'Stok awal + mutasi bersih kumulatif sampai tanggal terakhir periode; tanpa tabel stok awal, hanya kumulatif mutasi.',
        'Opening stock + cumulative net change up to the last date of the period; without an opening stock table, the cumulative change only.',
      ),
    },
    {
      id: 'value',
      name: t2('Nilai Mutasi', 'Movement Value'),
      table: 'movement',
      variants: [{ expression: 'SUM({c:movement.value})' }],
      format: { kind: 'currency', compact: true },
    },
    {
      id: 'movements',
      name: t2('Jumlah Mutasi', 'Movement Count'),
      table: 'movement',
      variants: [{ expression: 'COUNTROWS({t:movement})' }],
      format: { kind: 'number', decimals: 0 },
    },
    {
      id: 'activeItems',
      name: t2('Barang Aktif', 'Active Items'),
      table: 'movement',
      variants: [{ expression: 'DISTINCTCOUNTNOBLANK({c:movement.item})' }],
      format: { kind: 'number', decimals: 0 },
      description: t2('Barang dengan sedikitnya satu mutasi pada periode.', 'Items with at least one movement in the period.'),
    },
  ],
  pages: [
    {
      id: 'overview',
      name: t2('Ringkasan Persediaan', 'Inventory Overview'),
      visuals: [
        visual('year', 'slicer', [0, 0, 4, 4], { field: [cal.year] }, undefined, { slicerMode: 'dropdown' }),
        visual('cardClosing', 'card', [4, 0, 5, 4], { values: [msr('closing')] }),
        visual('cardIn', 'card', [9, 0, 5, 4], { values: [msr('qtyIn')] }),
        visual('cardOut', 'card', [14, 0, 5, 4], { values: [msr('qtyOut')] }),
        visual('cardItems', 'card', [19, 0, 5, 4], { values: [msr('activeItems')] }),
        visual('closingTrend', 'line', [0, 4, 14, 10], { axis: [cal.yearMonth], values: [msr('closing')] }, t2('Stok Akhir per Bulan', 'Closing Stock by Month')),
        visual('inOut', 'column', [14, 4, 10, 10], { axis: [cal.yearMonth], values: [msr('qtyIn'), msr('qtyOut')] }, t2('Masuk dan Keluar per Bulan', 'In and Out by Month')),
        visual('closingByItem', 'bar', [0, 14, 12, 10], { axis: [col('item', 'name')], values: [msr('closing')] }, t2('Stok Akhir per Barang', 'Closing Stock by Item'), {
          maxCategories: 20,
          dataLabels: true,
        }),
        visual('closingByWarehouse', 'bar', [12, 14, 12, 10], { axis: [col('warehouse', 'name')], values: [msr('closing')] }, t2('Stok Akhir per Gudang', 'Closing Stock by Warehouse'), {
          dataLabels: true,
        }),
      ],
    },
    {
      id: 'movements',
      name: t2('Mutasi', 'Movements'),
      visuals: [
        visual('category', 'slicer', [0, 0, 5, 10], { field: [col('item', 'category')] }),
        visual('byType', 'matrix', [5, 0, 19, 10], { rows: [col('movement', 'type')], columns: [cal.year], values: [msr('net')] }, t2('Mutasi Bersih per Jenis', 'Net Change by Type')),
        visual(
          'itemSummary',
          'table',
          [0, 10, 24, 10],
          { columns: [col('item', 'name')], values: [msr('opening'), msr('qtyIn'), msr('qtyOut'), msr('closing')] },
          t2('Rekap per Barang', 'Summary by Item'),
        ),
      ],
    },
  ],
};
