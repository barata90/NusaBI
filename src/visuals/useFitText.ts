import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Huruf terkecil sebuah angka utama (px). */
const LEAST = 15;

/**
 * Mengecilkan huruf sebuah tulisan sampai muat di tempatnya: angka dalam satu baris, kata-kata dalam `lines` baris. Lebarnya
 * dibaca dari huruf yang benar-benar tampil, karena situs yang memuat laporannya dapat memakai huruf dan ukuran sendiri.
 *
 * `room` dipasang di elemen setinggi nol selebar tempatnya: hanya lebar itu yang diamati, sehingga mengubah ukuran hurufnya tidak
 * memicu pengukuran berikutnya.
 */
export function useFitText(text: string, lines = 1): { word: RefObject<HTMLSpanElement | null>; room: RefObject<HTMLSpanElement | null> } {
  const word = useRef<HTMLSpanElement>(null);
  const room = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const [el, box] = [word.current, room.current];
    if (!el || !box) return;
    let seen = -1;
    const fits = () => el.scrollWidth <= el.clientWidth + 1 && (lines === 1 || el.scrollHeight <= el.clientHeight + 2);
    const fit = () => {
      if (box.clientWidth === seen) return;
      seen = box.clientWidth;
      el.style.fontSize = '';
      // Kata yang terlalu panjang harus terlihat sebagai tidak muat, bukan dipenggal di tengahnya.
      el.style.overflowWrap = 'normal';
      const full = parseFloat(getComputedStyle(el).fontSize);
      for (let size = full; !fits() && size > LEAST; ) {
        size = Math.max(LEAST, size * (lines === 1 ? Math.min(0.97, el.clientWidth / el.scrollWidth) : 0.93));
        el.style.fontSize = `${size.toFixed(2)}px`;
      }
      el.style.overflowWrap = '';
    };
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    fit();
    // Huruf yang baru selesai dimuat dapat lebih lebar daripada penggantinya.
    void document.fonts?.ready.then(() => {
      seen = -1;
      if (el.isConnected) fit();
    });
    return () => ro.disconnect();
  }, [text, lines]);
  return { word, room };
}
