import { useEffect } from 'react';
import { openProject } from './projects';
import { useUiStore, type View } from './uiStore';

/**
 * Alamat yang langsung membuka satu bagian aplikasi, mis. dari tautan di README atau di CV:
 * - `?project=cause-for-alarm` laporan sebuah proyek, dengan `&page=2` untuk halaman ketiganya;
 * - `?view=projects` (studio, warehouse, model, …) satu menu.
 * Laporan terbitan dan server tim memakai alamatnya sendiri (lihat publish.ts) dan tidak sampai ke sini.
 */
const VIEWS: View[] = ['home', 'projects', 'report', 'data', 'model', 'warehouse', 'studio', 'govern', 'lab'];

let done = false;

export function useStartAddress(active: boolean): void {
  useEffect(() => {
    if (!active || done) return;
    done = true;
    const ask = new URLSearchParams(location.search);
    const project = ask.get('project');
    const view = VIEWS.find((v) => v === ask.get('view'));
    if (view) useUiStore.getState().setView(view);
    if (project) void openProject(project, Math.max(0, Number(ask.get('page')) || 0));
  }, [active]);
}
