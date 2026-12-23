import { eq, sql } from 'drizzle-orm';
import type { Database } from '../db/db.module';
import { projects } from '../db/schema';
import { recordEvent } from '../integrations/events';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Kembalikan `count` slot ke proyek (dipanggil di transaksi yang sama dengan pembatalan alokasi).
 * Proyek `full` otomatis kembali `open`; status lain (closed/draft) tidak diubah.
 */
export async function returnSlots(tx: Tx | Database, projectId: string, count = 1) {
  const [p] = await tx
    .update(projects)
    .set({
      takenSlots: sql`GREATEST(${projects.takenSlots} - ${count}, 0)`,
      status: sql`CASE WHEN ${projects.status} = 'full' THEN 'open' ELSE ${projects.status} END::project_status`,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId))
    .returning();
  // Sebelumnya full (taken == max) bila sekarang open dengan taken + count == max.
  if (p && p.status === 'open' && p.takenSlots + count === p.maxSlots) {
    await recordEvent(tx, 'project.status_changed', { project_id: p.id, status: 'open', previous_status: 'full', release_at: null });
  }
  return p!;
}
