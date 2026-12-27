import type { Reports } from './reports';
import { nextRun } from './schedule';

/** Menjalankan pembaruan menurut jadwal, satu per satu. Jadwal yang terlewat saat server mati dijalankan begitu server hidup lagi. */
export class Scheduler {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly reports: Reports,
    private readonly timezone: string,
  ) {}

  async start(now = new Date()): Promise<void> {
    for (const r of this.reports.list()) {
      const last = (await this.reports.runs(r.id))[0];
      if (r.schedule && (!last || nextRun(r.schedule, new Date(last.started), this.timezone) <= now)) this.run(r.id);
    }
    this.plan();
  }

  /** Menyusun ulang semua jadwal, mis. sesudah laporan diterbitkan atau dihapus. */
  plan(): void {
    this.stop();
    for (const r of this.reports.list()) {
      if (!r.schedule) continue;
      const at = nextRun(r.schedule, new Date(), this.timezone).getTime();
      // Penghitung waktu JavaScript paling lama 24 hari; sisanya dihitung ulang.
      const wait = Math.min(at - Date.now(), 2 ** 31 - 1);
      this.timers.set(
        r.id,
        setTimeout(() => {
          if (Date.now() >= at) this.run(r.id);
          this.plan();
        }, wait),
      );
    }
  }

  private run(id: string): void {
    this.queue = this.queue.then(() => this.reports.refresh(id, null)).catch(() => undefined);
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
