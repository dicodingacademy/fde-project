import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { and, eq, lte, min } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module';
import { projects } from '../db/schema';
import { ProjectEventsBus } from '../events/project-events.bus';
import { recordEvent } from '../integrations/events';
import { toPublic } from './projects.service';

/**
 * Merilis proyek `scheduled` yang release_at-nya sudah lewat.
 * UPDATE ... RETURNING bersifat atomik, jadi aman walau dijalankan di beberapa instance.
 *
 * Selain polling 15 detik, setiap tick menyetel timer tepat ke release_at terdekat bila jatuh
 * sebelum polling berikutnya. Tanpa ini tiket bisa terbuka hingga 15 detik setelah jam yang
 * ditampilkan hitung mundur, padahal itu detik paling ramai saat war.
 */
@Injectable()
export class ReleaseScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ReleaseScheduler.name);
  private timer?: NodeJS.Timeout;
  private exact?: NodeJS.Timeout;
  private static readonly POLL_MS = 15_000;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly bus: ProjectEventsBus,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), ReleaseScheduler.POLL_MS);
    void this.tick();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
    clearTimeout(this.exact);
  }

  async tick() {
    try {
      const now = new Date();
      const released = await this.db
        .update(projects)
        .set({ status: 'open', publishedAt: now, updatedAt: now })
        .where(and(eq(projects.status, 'scheduled'), lte(projects.releaseAt, now)))
        .returning();
      for (const p of released) {
        this.logger.log(`Rilis terjadwal: ${p.title} (${p.id})`);
        // Kartu "Segera rilis" sudah ada di board → cukup diperbarui menjadi "Tersedia".
        this.bus.publish({ kind: 'updated', project: toPublic(p) });
        await recordEvent(this.db, 'project.status_changed', { project_id: p.id, status: 'open', previous_status: 'scheduled', release_at: p.releaseAt?.toISOString() ?? null });
      }
      await this.armExact();
    } catch (e) {
      this.logger.error('Gagal menjalankan rilis terjadwal', e as Error);
    }
  }

  /** Timer tepat waktu ke rilis terdekat bila jatuh sebelum polling berikutnya. */
  private async armExact() {
    const [row] = await this.db
      .select({ at: min(projects.releaseAt) })
      .from(projects)
      .where(eq(projects.status, 'scheduled'));
    const at = row?.at?.getTime();
    if (!at) return;
    const delay = at - Date.now();
    if (delay > ReleaseScheduler.POLL_MS) return;
    clearTimeout(this.exact);
    this.exact = setTimeout(() => void this.tick(), Math.max(0, delay) + 50);
  }
}
