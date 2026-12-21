import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module';
import { notifications } from '../db/schema';

export type NotificationKind = 'approved' | 'revision' | 'rejected' | 'expired' | 'reminder';

export interface NewNotification {
  kind: NotificationKind;
  title: string;
  body: string;
  href?: string | null;
}

/** Ditampilkan di popover: 20 terbaru cukup; yang lama tetap ada di email. */
const LIST_LIMIT = 20;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  /** Gagal menyimpan notifikasi tidak boleh menggagalkan aksi utamanya (review, rilis slot, dll.). */
  async push(studentId: string, n: NewNotification) {
    try {
      await this.db.insert(notifications).values({ studentId, ...n });
    } catch (e) {
      this.logger.warn(`Notifikasi untuk ${studentId} gagal disimpan: ${(e as Error).message}`);
    }
  }

  async unreadCount(studentId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.studentId, studentId), isNull(notifications.readAt)));
    return Number(row?.n ?? 0);
  }

  list(studentId: string) {
    return this.db
      .select()
      .from(notifications)
      .where(eq(notifications.studentId, studentId))
      .orderBy(desc(notifications.createdAt))
      .limit(LIST_LIMIT);
  }

  async markAllRead(studentId: string) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.studentId, studentId), isNull(notifications.readAt)));
  }
}
