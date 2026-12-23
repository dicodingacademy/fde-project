import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, lt, min, ne, sql } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { DB, type Database } from '../db/db.module';
import { allocations, projectContacts, projects, proposals, students } from '../db/schema';
import { proposalWindowMs } from '../proposals/proposal-window';
import { recordEvent } from '../integrations/events';
import { BOARD_STATUSES, ProjectEventsBus, PublicProject } from '../events/project-events.bus';

/** Kolom yang boleh tampil ke siswa mana pun. Sengaja whitelist — bukan `select *`. */
export const publicProjectColumns = {
  id: projects.id,
  title: projects.title,
  businessName: projects.businessName,
  category: projects.category,
  location: projects.location,
  summary: projects.summary,
  status: projects.status,
  maxSlots: projects.maxSlots,
  takenSlots: projects.takenSlots,
  publishedAt: projects.publishedAt,
  releaseAt: projects.releaseAt,
  tags: projects.tags,
};

/** Brief lengkap untuk halaman detail & proyek saya (tetap TANPA kontak). */
export const briefColumns = {
  ...publicProjectColumns,
  submissionId: projects.submissionId,
  profile: projects.profile,
  problem: projects.problem,
  problemNote: projects.problemNote,
  needs: projects.needs,
  outputs: projects.outputs,
  businessFacts: projects.businessFacts,
  deadline: projects.deadline,
  duration: projects.duration,
  workFormat: projects.workFormat,
  bannerUrl: projects.bannerUrl,
  createdAt: projects.createdAt,
};

export function toPublic(p: PublicProject & Record<string, unknown>): PublicProject {
  return {
    id: p.id,
    title: p.title,
    businessName: p.businessName,
    category: p.category,
    location: p.location,
    summary: p.summary,
    status: p.status,
    maxSlots: p.maxSlots,
    takenSlots: p.takenSlots,
    publishedAt: p.publishedAt,
    releaseAt: p.releaseAt,
    tags: p.tags,
  };
}

export type ClaimResult =
  | { ok: true; project: PublicProject; proposalDueAt: Date }
  | { ok: false; reason: 'not_eligible' | 'already_claimed' | 'rejected_before' | 'limit_reached' | 'unavailable'; message: string };

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly bus: ProjectEventsBus,
  ) {}

  /** Semua kartu board: open → segera rilis → penuh. */
  listBoard() {
    return this.db
      .select(publicProjectColumns)
      .from(projects)
      .where(inArray(projects.status, [...BOARD_STATUSES]))
      .orderBy(
        sql`CASE ${projects.status} WHEN 'open' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END`,
        asc(projects.releaseAt),
        desc(projects.publishedAt),
      );
  }

  /** Proyek lain yang masih punya slot (untuk mengarahkan siswa yang kalah cepat). */
  async alternatives(excludeId: string, category: string | null) {
    const rows = await this.db
      .select({ category: projects.category, n: count() })
      .from(projects)
      .where(and(eq(projects.status, 'open'), lt(projects.takenSlots, projects.maxSlots), ne(projects.id, excludeId)))
      .groupBy(projects.category);
    const total = rows.reduce((a, r) => a + Number(r.n), 0);
    const same = category ? Number(rows.find((r) => r.category === category)?.n ?? 0) : 0;
    return { total, same };
  }

  /** Waktu rilis terjadwal terdekat (untuk badge "Rilis batch berikutnya"). */
  async nextRelease(): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: min(projects.releaseAt) })
      .from(projects)
      .where(and(eq(projects.status, 'scheduled'), sql`${projects.releaseAt} > now()`));
    return row?.at ?? null;
  }

  /** Detail publik: brief lengkap tanpa kontak. */
  async findPublic(id: string) {
    const [row] = await this.db
      .select(briefColumns)
      .from(projects)
      .where(and(eq(projects.id, id), inArray(projects.status, [...BOARD_STATUSES])));
    return row ?? null;
  }

  /** Brief untuk pratinjau admin ("Lihat sebagai siswa"): status apa pun, termasuk draft. */
  async findBrief(id: string) {
    const [row] = await this.db.select({ ...briefColumns, status: projects.status }).from(projects).where(eq(projects.id, id));
    return row ?? null;
  }

  /**
   * Klaim slot secara atomik.
   *
   * 1. Kunci baris siswa (FOR UPDATE) → dua klik paralel dari siswa yang sama diserialkan,
   *    sehingga batas max_active_projects tidak bisa dilampaui.
   * 2. Conditional UPDATE — PostgreSQL mengunci baris proyek; transaksi pesaing menunggu lalu
   *    mengevaluasi ulang WHERE terhadap nilai terbaru (READ COMMITTED), jadi slot tak pernah oversold:
   *      UPDATE projects SET taken_slots = taken_slots + 1
   *      WHERE id = $1 AND status = 'open' AND taken_slots < max_slots RETURNING *
   * 3. INSERT allocations, lalu set status 'full' bila taken_slots == max_slots.
   */
  async claim(projectId: string, studentId: string): Promise<ClaimResult> {
    try {
      const result = await this.db.transaction(async (tx): Promise<ClaimResult> => {
        const [student] = await tx
          .select({ maxActive: students.maxActiveProjects })
          .from(students)
          .where(and(eq(students.id, studentId), eq(students.eligible, true)))
          .for('update');
        if (!student) {
          return { ok: false, reason: 'not_eligible', message: 'Akun Anda tidak terdaftar sebagai peserta eligible.' };
        }

        const active = await tx
          .select({ projectId: allocations.projectId })
          .from(allocations)
          .where(and(eq(allocations.studentId, studentId), eq(allocations.status, 'active')));
        if (active.some((a) => a.projectId === projectId)) {
          return { ok: false, reason: 'already_claimed', message: 'Anda sudah mengambil proyek ini.' };
        }
        // Proposal untuk proyek ini pernah ditolak → tidak bisa diambil ulang (cegah putaran klaim-tolak).
        const [rejected] = await tx
          .select({ id: allocations.id })
          .from(allocations)
          .where(
            and(
              eq(allocations.studentId, studentId),
              eq(allocations.projectId, projectId),
              eq(allocations.cancelReason, 'proposal_rejected'),
            ),
          )
          .limit(1);
        if (rejected) {
          return {
            ok: false,
            reason: 'rejected_before',
            message: 'Proposal Anda untuk proyek ini sudah pernah ditolak. Silakan pilih proyek lain.',
          };
        }
        if (active.length >= student.maxActive) {
          return {
            ok: false,
            reason: 'limit_reached',
            message: `Anda sudah mencapai batas ${student.maxActive} proyek aktif.`,
          };
        }

        const [updated] = await tx
          .update(projects)
          .set({ takenSlots: sql`${projects.takenSlots} + 1`, updatedAt: new Date() })
          .where(and(eq(projects.id, projectId), eq(projects.status, 'open'), lt(projects.takenSlots, projects.maxSlots)))
          .returning();
        if (!updated) {
          return {
            ok: false,
            reason: 'unavailable',
            message: 'Maaf, kuota proyek ini baru saja habis atau proyek sudah tidak dibuka.',
          };
        }

        // Slot ditahan selama jendela proposal; lewat dari itu dilepas otomatis (ProposalExpiryScheduler).
        const proposalDueAt = new Date(Date.now() + proposalWindowMs());
        const [alloc] = await tx.insert(allocations).values({ projectId, studentId, proposalDueAt }).returning({ id: allocations.id });
        await recordEvent(tx, 'allocation.created', {
          allocation_id: alloc!.id,
          project_id: projectId,
          student_id: studentId,
          proposal_due_at: proposalDueAt.toISOString(),
        });

        let project = updated;
        if (updated.takenSlots >= updated.maxSlots) {
          [project] = await tx
            .update(projects)
            .set({ status: 'full', updatedAt: new Date() })
            .where(eq(projects.id, projectId))
            .returning();
          await recordEvent(tx, 'project.status_changed', { project_id: projectId, status: 'full', previous_status: 'open', release_at: null });
        }
        return { ok: true, project: toPublic(project), proposalDueAt };
      });

      if (result.ok) {
        this.bus.publish({ kind: 'updated', project: result.project, actorStudentId: studentId, actorChange: 'claimed' });
      }
      return result;
    } catch (e) {
      // Lapisan pengaman kedua: partial unique index allocations (project_id, student_id) WHERE active.
      if (e instanceof DatabaseError && e.code === '23505') {
        return { ok: false, reason: 'already_claimed', message: 'Anda sudah mengambil proyek ini.' };
      }
      this.logger.error(e);
      throw e;
    }
  }

  /**
   * Satu-satunya query siswa yang menyentuh project_contacts — dibatasi alokasi aktif milik siswa sendiri,
   * dan kontak HANYA ikut terbawa bila proposal alokasi itu sudah disetujui admin (syarat ada di JOIN,
   * jadi sebelum disetujui datanya tidak pernah keluar dari database). `contact` null = masih terkunci.
   */
  myProjects(studentId: string) {
    return this.db
      .select({
        allocationId: allocations.id,
        claimedAt: allocations.claimedAt,
        allocationStatus: allocations.status,
        proposalDueAt: allocations.proposalDueAt,
        proposal: {
          id: proposals.id,
          status: proposals.status,
          docUrl: proposals.docUrl,
          summary: proposals.summary,
          adminNote: proposals.adminNote,
          submittedAt: proposals.submittedAt,
          reviewedAt: proposals.reviewedAt,
        },
        project: briefColumns,
        contact: {
          picName: projectContacts.picName,
          picRole: projectContacts.picRole,
          whatsapp: projectContacts.whatsapp,
          email: projectContacts.email,
          address: projectContacts.address,
          mapsUrl: projectContacts.mapsUrl,
          groupName: projectContacts.groupName,
          groupUrl: projectContacts.groupUrl,
          notes: projectContacts.notes,
        },
      })
      .from(allocations)
      .innerJoin(projects, eq(projects.id, allocations.projectId))
      .leftJoin(proposals, eq(proposals.allocationId, allocations.id))
      .leftJoin(
        projectContacts,
        and(eq(projectContacts.projectId, projects.id), eq(proposals.status, 'approved')),
      )
      .where(and(eq(allocations.studentId, studentId), inArray(allocations.status, ['active', 'completed'])))
      .orderBy(desc(allocations.claimedAt));
  }
}
