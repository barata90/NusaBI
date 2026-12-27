import { useCallback, useEffect, useRef, type RefObject } from 'react';

/**
 * Kotak yang dapat digulir ke samping. Selama masih ada isi di sebelah kanan, tepinya memudar (`.more-aside` di `index.css`), dan
 * bayangan itu hilang begitu kolom terakhir terlihat atau semuanya memang muat.
 */
export function useMoreAside(): { ref: RefObject<HTMLDivElement | null>; onScroll(): void; className: string; 'data-end': string } {
  const ref = useRef<HTMLDivElement>(null);
  const onScroll = useCallback(() => {
    const el = ref.current;
    el?.toggleAttribute('data-end', el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
  }, []);
  // Isinya dapat berganti tanpa ukuran kotaknya berubah, sehingga diperiksa sesudah setiap gambar ulang.
  useEffect(onScroll);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onScroll]);
  return { ref, onScroll, className: 'more-aside', 'data-end': '' };
}
