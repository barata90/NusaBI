/**
 * Lapisan teks tak terlihat untuk ekspor PDF (T26). Halaman PDF berisi gambar kanvas; teks yang tampil
 * di kanvas (judul, kartu, tabel, matriks, slicer, keterangan) ditulis ulang di posisi yang sama dengan
 * mode render "invisible", sehingga angka dapat dicari, dipilih, dan dibaca pembaca layar. Isi grafik
 * yang digambar di kanvas HTML tidak berupa teks DOM, jadi tidak ikut (tampilan tabel grafik tersedia).
 */

export interface TextRun {
  text: string;
  x: number;
  y: number;
  /** Ukuran huruf dalam piksel CSS. */
  size: number;
}

/** Huruf standar PDF hanya mengenal Latin-1 (WinAnsi); karakter lain diganti padanan terdekat. */
export function toLatin1(text: string): string {
  return text
    .replace(/[\u00a0\u2007\u2009\u202f]/g, ' ')
    .replace(/[\u2212\u2010\u2011\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2248/g, '~')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clipped(node: Element, rect: DOMRect, root: Element): boolean {
  for (let el: Element | null = node; el && el !== root; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return true;
    if (/(hidden|auto|scroll|clip)/.test(cs.overflow + cs.overflowX + cs.overflowY)) {
      const box = el.getBoundingClientRect();
      if (rect.bottom <= box.top || rect.top >= box.bottom || rect.right <= box.left || rect.left >= box.right) return true;
    }
  }
  return false;
}

/** Potongan teks yang terlihat di dalam `root`, dengan koordinat relatif terhadap sudut kiri atas `root`. */
export function collectTextRuns(root: HTMLElement, skip: (el: Element) => boolean): TextRun[] {
  const base = root.getBoundingClientRect();
  const runs: TextRun[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    const text = toLatin1(n.textContent ?? '');
    if (!parent || !text) continue;
    if (skip(parent) || parent.closest('.sr-only')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rect = range.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || clipped(parent, rect, root)) continue;
    const size = parseFloat(getComputedStyle(parent).fontSize) || 12;
    runs.push({ text, x: rect.left - base.left, y: rect.top - base.top + Math.min(rect.height, size * 1.25) * 0.8, size });
  }
  return runs;
}
