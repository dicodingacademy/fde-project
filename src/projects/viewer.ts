import { and, count, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/db.module';
import { allocations, notifications, students } from '../db/schema';
import type { SessionUser } from '../common/session';

/** Konteks penonton yang menentukan tampilan tombol di project-card. */
export interface Viewer {
  role: 'student' | 'admin';
  studentId: string | null;
  claimedIds: Set<string>;
  activeCount: number;
  maxActive: number;
  unread: number; // notifikasi belum dibaca (lonceng navbar)
}

export async function loadViewer(db: Database, user: SessionUser): Promise<Viewer> {
  if (user.role !== 'student') {
    return { role: 'admin', studentId: null, claimedIds: new Set(), activeCount: 0, maxActive: 0, unread: 0 };
  }
  const [student] = await db
    .select({ maxActive: students.maxActiveProjects })
    .from(students)
    .where(eq(students.id, user.uid));
  const [rows, [unread]] = await Promise.all([
    db
      .select({ projectId: allocations.projectId })
      .from(allocations)
      .where(and(eq(allocations.studentId, user.uid), eq(allocations.status, 'active'))),
    db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.studentId, user.uid), isNull(notifications.readAt))),
  ]);
  return {
    role: 'student',
    studentId: user.uid,
    claimedIds: new Set(rows.map((r) => r.projectId)),
    activeCount: rows.length,
    maxActive: student?.maxActive ?? 1,
    unread: Number(unread?.n ?? 0),
  };
}
