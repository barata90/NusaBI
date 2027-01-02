import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Perbandingan huruf terkecil terhadap ukuran semestinya. */
const LEAST = 0.66;

/**
 * Mengecilkan huruf sebuah blok teks (kepala dan paragraf) sampai seluruhnya terlihat di kotaknya, lewat variabel CSS `--fit`.
 * Kotak yang cukup tinggi tidak berubah. `box` dipasang di kotaknya, `body` di isinya.
 */
export function useFitBlock(text: string): { box: RefObject<HTMLDivElement | null>; body: RefObject<HTMLDivElement | null> } {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [outer, inner] = [box.current, body.current];
    if (!outer || !inner) return;
    const fit = () => {
      let scale = 1;
      inner.style.removeProperty('--fit');
      // Di mode Edit kotaknya berjarak dalam, jadi tempat yang tersisa lebih pendek daripada kotaknya.
      const { paddingTop, paddingBottom } = getComputedStyle(outer);
      const room = outer.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
      // Di ponsel kotaknya setinggi isinya, sehingga selalu muat.
      while (inner.scrollHeight > room + 1 && scale > LEAST && outer.clientHeight > 0) {
        scale = Math.max(LEAST, scale - 0.04);
        inner.style.setProperty('--fit', scale.toFixed(2));
      }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(outer);
    fit();
    void document.fonts?.ready.then(() => inner.isConnected && fit());
    return () => ro.disconnect();
  }, [text]);
  return { box, body };
}
