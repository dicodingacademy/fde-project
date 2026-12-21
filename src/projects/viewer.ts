import { and, count, eq, isNull, or } from 'drizzle-orm';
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
  rejectedIds: Set<string>; // proyek yang proposalnya pernah ditolak → tidak bisa diambil lagi
  proposalDue: Date | null; // tenggat kirim/kirim ulang proposal terdekat (chip di topbar)
}

export async function loadViewer(db: Database, user: SessionUser): Promise<Viewer> {
  if (user.role !== 'student') {
    return {
      role: 'admin',
      studentId: null,
      claimedIds: new Set(),
      activeCount: 0,
      maxActive: 0,
      unread: 0,
      rejectedIds: new Set(),
      proposalDue: null,
    };
  }
  const [student] = await db
    .select({ maxActive: students.maxActiveProjects })
    .from(students)
    .where(eq(students.id, user.uid));
  const [rows, [unread]] = await Promise.all([
    db
      .select({
        projectId: allocations.projectId,
        status: allocations.status,
        dueAt: allocations.proposalDueAt,
        submittedAt: allocations.proposalSubmittedAt,
      })
      .from(allocations)
      .where(
        and(
          eq(allocations.studentId, user.uid),
          or(eq(allocations.status, 'active'), eq(allocations.cancelReason, 'proposal_rejected')),
        ),
      ),
    db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.studentId, user.uid), isNull(notifications.readAt))),
  ]);
  const active = rows.filter((r) => r.status === 'active');
  return {
    role: 'student',
    studentId: user.uid,
    claimedIds: new Set(active.map((r) => r.projectId)),
    activeCount: active.length,
    maxActive: student?.maxActive ?? 1,
    unread: Number(unread?.n ?? 0),
    rejectedIds: new Set(rows.filter((r) => r.status !== 'active').map((r) => r.projectId)),
    // Belum dikirim (atau revisi belum dikirim ulang) dan tenggatnya belum lewat.
    proposalDue:
      active
        .filter((r) => !r.submittedAt && r.dueAt && r.dueAt.getTime() > Date.now())
        .map((r) => r.dueAt!)
        .sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
  };
}
