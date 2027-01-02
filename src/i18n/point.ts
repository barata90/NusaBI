/** Teks opsi yang menunjuk ke jawabannya (format laporan 18). Bahasa Indonesia menentukan kunci; bahasa Inggris harus lengkap. */
export const pointId = {
  'palette.doha': 'Doha',
  'opt.scalePalette': 'Warna pertama palet laporan',
  'opt.highlight': 'Yang ditonjolkan',
  'opt.highlightHint': 'Yang dipilih tetap berwarna, yang lain abu-abu. Tanpa pilihan, semuanya berwarna.',
  'opt.band': 'Gambar dua measure di Tooltip sebagai pita (batas bawah, batas atas)',
  'opt.diagonal': 'Garis tempat X sama dengan Y',
  'opt.compare': 'Nilai kedua adalah',
  'opt.compareTarget': 'Sasaran yang harus dicapai',
  'opt.compareAgainst': 'Pembanding',
  'opt.compareLabel': 'Keterangan pembanding',
  'opt.compareLabelPlaceholder': 'mis. tahun lalu',
  'kpi.up': 'Naik dari',
  'kpi.down': 'Turun dari',
  'kpi.same': 'Sama dengan',
} as const;

export const pointEn: Record<keyof typeof pointId, string> = {
  'palette.doha': 'Doha',
  'opt.scalePalette': "First colour of the report's palette",
  'opt.highlight': 'Highlight',
  'opt.highlightHint': 'The chosen names keep their colour and the rest turn grey. With none chosen, everything keeps its colour.',
  'opt.band': 'Draw two tooltip measures as a band (lower limit, upper limit)',
  'opt.diagonal': 'Line where X equals Y',
  'opt.compare': 'The second value is',
  'opt.compareTarget': 'A target to reach',
  'opt.compareAgainst': 'A comparison',
  'opt.compareLabel': 'Words for the comparison',
  'opt.compareLabelPlaceholder': 'e.g. last year',
  'kpi.up': 'Up from',
  'kpi.down': 'Down from',
  'kpi.same': 'Same as',
};
