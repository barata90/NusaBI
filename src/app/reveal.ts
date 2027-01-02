/** Menggulir kanvas ke sebuah visual dan menandainya sebentar, supaya perubahan lewat kalimat langsung terlihat. */
export function revealVisual(id: string | undefined): void {
  if (!id || typeof document === 'undefined') return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let tries = 0;
  const look = () => {
    const frame = document.querySelector<HTMLElement>(`[data-visual-id="${CSS.escape(id)}"]`);
    // Visual yang baru dibuat muncul satu atau dua bingkai kemudian.
    if (!frame) return void (tries++ < 20 && setTimeout(look, 50));
    frame.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    if (!still) frame.animate([{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 3px var(--accent)', offset: 0.7 }, { boxShadow: '0 0 0 3px transparent' }], { duration: 1800 });
  };
  setTimeout(look, 60);
}
