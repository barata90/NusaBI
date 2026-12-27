/** Tinggi titik yang terakhir disentuh pembaca di dalam sebuah visual (piksel dari atas layar); 0 = tidak ada yang perlu dijaga. */
export const tapped = { y: 0 };

export function noteTap(e: { clientY: number; target: EventTarget }): void {
  tapped.y = e.target instanceof Element && e.target.closest('[data-visual-id]') ? e.clientY : 0;
}
