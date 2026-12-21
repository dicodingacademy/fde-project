import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { Project } from '../db/schema';

/** Kolom proyek yang aman disiarkan (tanpa kontak — memang tidak ada di tabel projects). */
export type PublicProject = Pick<
  Project,
  | 'id'
  | 'title'
  | 'businessName'
  | 'category'
  | 'location'
  | 'summary'
  | 'status'
  | 'maxSlots'
  | 'takenSlots'
  | 'publishedAt'
  | 'releaseAt'
  | 'tags'
>;

/** Status yang tampil di board siswa. `scheduled` tampil sebagai kartu "Segera rilis" (tidak bisa diklaim). */
export const BOARD_STATUSES = ['open', 'full', 'scheduled'] as const satisfies readonly Project['status'][];
export const isOnBoard = (status: Project['status']) => (BOARD_STATUSES as readonly string[]).includes(status);

export type ProjectEvent =
  /** Proyek baru masuk board (publish/jadwalkan dari draft) → kartu disisipkan di awal grid. */
  | { kind: 'published'; project: PublicProject }
  /** Kartu yang sudah ada berubah (slot/status/isi, termasuk scheduled → open). actorStudentId diisi saat klaim/pembatalan. */
  | {
      kind: 'updated';
      project: PublicProject;
      actorStudentId?: string;
      actorChange?: 'claimed' | 'released';
    }
  /** Proyek ditarik dari board (closed / dikembalikan ke draft). */
  | { kind: 'removed'; projectId: string };

/**
 * Event bus in-memory. Cukup untuk satu instance; untuk multi-instance,
 * ganti `publish` dengan Postgres NOTIFY / Redis pub-sub lalu teruskan ke subject ini.
 */
@Injectable()
export class ProjectEventsBus implements OnModuleDestroy {
  private readonly subject = new Subject<ProjectEvent>();
  readonly events$ = this.subject.asObservable();

  publish(event: ProjectEvent) {
    this.subject.next(event);
  }

  onModuleDestroy() {
    this.subject.complete();
  }
}
