import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, ilike, max, or, sql } from 'drizzle-orm';
import { recordEvent } from '../integrations/events';
import { returnSlots } from '../projects/slots';
import { removeBanner } from '../uploads/banner.storage';
import { DB, type Database } from '../db/db.module';
import {
  allocations,
  projectContacts,
  projects,
  ProjectStatus,
  projectStatus,
  students,
  tallySubmissions,
} from '../db/schema';
import { isOnBoard, ProjectEventsBus } from '../events/project-events.bus';
import { toPublic } from '../projects/projects.service';

export interface ProjectForm {
  title?: string;
  businessName?: string;
  category?: string;
  location?: string;
  summary?: string;
  tags?: string;
  profile?: string;
  problem?: string;
  problemNote?: string;
  needs?: string;
  outputs?: string;
  businessFacts?: string;
  deadline?: string;
  duration?: string;
  workFormat?: string;
  maxSlots?: string;
  picName?: string;
  picRole?: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  mapsUrl?: string;
  groupName?: string;
  groupUrl?: string;
  notes?: string;
}

const parseTags = (v?: string) =>
  [...new Set((v ?? '').split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 8).map((t) => t.slice(0, 40));

function parseSlots(v: unknown, min = 1): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new BadRequestException('Kuota slot harus bilangan bulat 1–100.');
  if (n < min) throw new BadRequestException(`Kuota tidak boleh di bawah slot yang sudah terisi (${min}).`);
  return n;
}

function parseDate(v?: string): string | null {
  const t = clean(v);
  if (!t) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) {
    throw new BadRequestException('Format batas pengerjaan harus YYYY-MM-DD.');
  }
  return t;
}

function parseUrl(v?: string): string | null {
  const t = clean(v);
  if (!t) return null;
  try {
    const u = new URL(t);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    /* jatuh ke error di bawah */
  }
  throw new BadRequestException(`URL tidak valid: ${t}`);
}

export const ADMIN_FILTERS = ['draft', 'scheduled', 'open', 'full', 'closed'] as const;

const clean = (v?: string) => {
  const t = (v ?? '').trim();
  return t.length ? t : null;
};

/** Input datetime-local diasumsikan WIB (UTC+7). */
export function parseWib(value?: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value.length === 16 ? value + ':00' : value}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly bus: ProjectEventsBus,
  ) {}

  // ── Proyek / submission ────────────────────────────────────────────────
  private rowQuery() {
    return this.db
      .select({
        id: projects.id,
        businessName: projects.businessName,
        category: projects.category,
        location: projects.location,
        submissionId: projects.submissionId,
        status: projects.status,
        maxSlots: projects.maxSlots,
        takenSlots: projects.takenSlots,
        releaseAt: projects.releaseAt,
        createdAt: projects.createdAt,
        picName: projectContacts.picName,
      })
      .from(projects)
      .leftJoin(projectContacts, eq(projectContacts.projectId, projects.id));
  }

  /** Baris tabel kurasi, dengan pencarian (nama UMKM / judul / PIC / ID Tally) dan filter status. */
  listRows(status?: string, q?: string) {
    const valid = (projectStatus.enumValues as readonly string[]).includes(status ?? '');
    const term = (q ?? '').trim();
    const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    return this.rowQuery()
      .where(
        and(
          valid ? eq(projects.status, status as ProjectStatus) : undefined,
          term
            ? or(
                ilike(projects.businessName, like),
                ilike(projects.title, like),
                ilike(projectContacts.picName, like),
                ilike(projects.submissionId, like),
              )
            : undefined,
        ),
      )
      .orderBy(desc(projects.createdAt));
  }

  async getRow(id: string) {
    const [row] = await this.rowQuery().where(eq(projects.id, id));
    if (!row) throw new NotFoundException('Proyek tidak ditemukan');
    return row;
  }

  /** Angka kartu statistik di atas tabel kurasi. */
  async stats() {
    const [s] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        draft: sql<number>`count(*) FILTER (WHERE ${projects.status} = 'draft')::int`,
        draftToday: sql<number>`count(*) FILTER (WHERE ${projects.status} = 'draft' AND ${projects.createdAt} >= date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')::int`,
        scheduled: sql<number>`count(*) FILTER (WHERE ${projects.status} = 'scheduled')::int`,
        nextRelease: sql<Date | null>`min(${projects.releaseAt}) FILTER (WHERE ${projects.status} = 'scheduled')`,
        open: sql<number>`count(*) FILTER (WHERE ${projects.status} = 'open')::int`,
        openSlots: sql<number>`coalesce(sum(${projects.maxSlots} - ${projects.takenSlots}) FILTER (WHERE ${projects.status} = 'open'), 0)::int`,
        full: sql<number>`count(*) FILTER (WHERE ${projects.status} = 'full')::int`,
      })
      .from(projects);
    const [last] = await this.db.select({ at: max(tallySubmissions.receivedAt) }).from(tallySubmissions);
    return { ...s!, nextRelease: s!.nextRelease ? new Date(s!.nextRelease) : null, lastSubmissionAt: last?.at ?? null };
  }

  /** Ubah kuota dari tabel kurasi (inline). Status open/full menyesuaikan, board diperbarui. */
  async setMaxSlots(id: string, value: unknown) {
    const updated = await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(projects).where(eq(projects.id, id)).for('update');
      if (!current) throw new NotFoundException('Proyek tidak ditemukan');
      const maxSlots = parseSlots(value, current.takenSlots);
      let status = current.status;
      if (status === 'open' || status === 'full') status = current.takenSlots >= maxSlots ? 'full' : 'open';
      const [p] = await tx
        .update(projects)
        .set({ maxSlots, status, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();
      return p!;
    });
    if (isOnBoard(updated.status)) this.bus.publish({ kind: 'updated', project: toPublic(updated) });
    return updated;
  }

  async getProject(id: string) {
    const [row] = await this.db
      .select({ project: projects, contact: projectContacts, rawPayload: tallySubmissions.rawPayload })
      .from(projects)
      .leftJoin(projectContacts, eq(projectContacts.projectId, projects.id))
      .leftJoin(tallySubmissions, eq(tallySubmissions.submissionId, projects.submissionId))
      .where(eq(projects.id, id));
    if (!row) throw new NotFoundException('Proyek tidak ditemukan');
    const allocs = await this.db
      .select({
        id: allocations.id,
        status: allocations.status,
        claimedAt: allocations.claimedAt,
        studentName: students.name,
        studentEmail: students.email,
      })
      .from(allocations)
      .innerJoin(students, eq(students.id, allocations.studentId))
      .where(eq(allocations.projectId, id))
      .orderBy(asc(allocations.claimedAt));
    return { ...row, allocations: allocs };
  }

  async updateProject(id: string, form: ProjectForm) {
    parseSlots(form.maxSlots);
    const deadline = parseDate(form.deadline);
    const mapsUrl = parseUrl(form.mapsUrl);
    const groupUrl = parseUrl(form.groupUrl);
    const title = clean(form.title);
    const businessName = clean(form.businessName);
    if (!title || !businessName) throw new BadRequestException('Judul dan nama usaha wajib diisi.');

    const updated = await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(projects).where(eq(projects.id, id)).for('update');
      if (!current) throw new NotFoundException('Proyek tidak ditemukan');
      const maxSlots = parseSlots(form.maxSlots, current.takenSlots);
      let status = current.status;
      if (status === 'open' || status === 'full') status = current.takenSlots >= maxSlots ? 'full' : 'open';

      const [p] = await tx
        .update(projects)
        .set({
          title,
          businessName,
          category: clean(form.category),
          location: clean(form.location),
          summary: clean(form.summary),
          tags: parseTags(form.tags),
          profile: clean(form.profile),
          problem: clean(form.problem),
          problemNote: clean(form.problemNote),
          needs: clean(form.needs),
          outputs: clean(form.outputs),
          businessFacts: clean(form.businessFacts),
          deadline,
          duration: clean(form.duration),
          workFormat: clean(form.workFormat),
          maxSlots,
          status,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, id))
        .returning();

      const contact = {
        picName: clean(form.picName),
        picRole: clean(form.picRole),
        whatsapp: clean(form.whatsapp),
        email: clean(form.email),
        address: clean(form.address),
        mapsUrl,
        groupName: clean(form.groupName),
        groupUrl,
        notes: clean(form.notes),
        updatedAt: new Date(),
      };
      await tx
        .insert(projectContacts)
        .values({ projectId: id, ...contact })
        .onConflictDoUpdate({ target: projectContacts.projectId, set: contact });
      return p!;
    });

    if (isOnBoard(updated.status)) this.bus.publish({ kind: 'updated', project: toPublic(updated) });
    return updated;
  }

  /** Siarkan perubahan status ke board: kartu muncul, berubah, atau hilang. */
  private broadcastTransition(before: ProjectStatus, project: typeof projects.$inferSelect) {
    if (before !== project.status) {
      recordEvent(this.db, 'project.status_changed', {
        project_id: project.id,
        status: project.status,
        previous_status: before,
        release_at: project.releaseAt?.toISOString() ?? null,
      }).catch((e) => this.logger.warn(`Gagal mencatat event webhook: ${e}`));
    }
    const was = isOnBoard(before);
    const now = isOnBoard(project.status);
    if (was && now) this.bus.publish({ kind: 'updated', project: toPublic(project) });
    else if (now) this.bus.publish({ kind: 'published', project: toPublic(project) });
    else if (was) this.bus.publish({ kind: 'removed', projectId: project.id });
  }

  async publishNow(id: string) {
    const [before] = await this.db.select({ status: projects.status }).from(projects).where(eq(projects.id, id));
    const now = new Date();
    const [p] = await this.db
      .update(projects)
      .set({
        status: sql`CASE WHEN ${projects.takenSlots} >= ${projects.maxSlots} THEN 'full' ELSE 'open' END::project_status`,
        publishedAt: now,
        releaseAt: null,
        updatedAt: now,
      })
      .where(and(eq(projects.id, id), sql`${projects.status} IN ('draft','scheduled','closed')`))
      .returning();
    if (!p || !before) throw new BadRequestException('Proyek sudah tayang atau tidak ditemukan.');
    this.broadcastTransition(before.status, p);
    return p;
  }

  async schedule(id: string, releaseAtInput?: string) {
    const releaseAt = parseWib(releaseAtInput);
    if (!releaseAt || releaseAt.getTime() <= Date.now()) {
      throw new BadRequestException('Waktu rilis harus diisi dan berada di masa depan.');
    }
    return this.setHiddenStatus(id, 'scheduled', { releaseAt });
  }

  close(id: string) {
    return this.setHiddenStatus(id, 'closed');
  }

  backToDraft(id: string) {
    return this.setHiddenStatus(id, 'draft', { releaseAt: null });
  }

  private async setHiddenStatus(id: string, status: ProjectStatus, extra: Partial<typeof projects.$inferInsert> = {}) {
    const [before] = await this.db.select({ status: projects.status }).from(projects).where(eq(projects.id, id));
    if (!before) throw new NotFoundException('Proyek tidak ditemukan');
    const [p] = await this.db
      .update(projects)
      .set({ status, ...extra, updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    this.broadcastTransition(before.status, p!);
    return p!;
  }

  /** Ganti foto banner; file lokal lama dihapus. `url = null` → hapus banner. */
  async setBanner(id: string, url: string | null) {
    const [before] = await this.db.select({ bannerUrl: projects.bannerUrl }).from(projects).where(eq(projects.id, id));
    if (!before) throw new NotFoundException('Proyek tidak ditemukan');
    await this.db.update(projects).set({ bannerUrl: url, updatedAt: new Date() }).where(eq(projects.id, id));
    if (before.bannerUrl && before.bannerUrl !== url) await removeBanner(before.bannerUrl);
  }

  // ── Alokasi ────────────────────────────────────────────────────────────
  listAllocations() {
    return this.db
      .select({
        id: allocations.id,
        status: allocations.status,
        cancelReason: allocations.cancelReason,
        claimedAt: allocations.claimedAt,
        studentName: students.name,
        studentEmail: students.email,
        cohort: students.cohort,
        projectId: projects.id,
        projectTitle: projects.title,
        businessName: projects.businessName,
        picName: projectContacts.picName,
        whatsapp: projectContacts.whatsapp,
        picEmail: projectContacts.email,
      })
      .from(allocations)
      .innerJoin(students, eq(students.id, allocations.studentId))
      .innerJoin(projects, eq(projects.id, allocations.projectId))
      .leftJoin(projectContacts, eq(projectContacts.projectId, projects.id))
      .orderBy(desc(allocations.claimedAt));
  }

  async allocationsCsv(): Promise<string> {
    const rows = await this.listAllocations();
    const header = [
      'allocation_id',
      'status',
      'cancel_reason',
      'claimed_at',
      'student_name',
      'student_email',
      'cohort',
      'project_id',
      'project_title',
      'business_name',
      'pic_name',
      'pic_whatsapp',
      'pic_email',
    ];
    const lines = rows.map((r) =>
      [
        r.id,
        r.status,
        r.cancelReason,
        r.claimedAt.toISOString(),
        r.studentName,
        r.studentEmail,
        r.cohort,
        r.projectId,
        r.projectTitle,
        r.businessName,
        r.picName,
        r.whatsapp,
        r.picEmail,
      ]
        .map(csvCell)
        .join(','),
    );
    // BOM agar Excel membaca UTF-8 dengan benar.
    return '﻿' + [header.join(','), ...lines].join('\r\n') + '\r\n';
  }

  /** Batalkan alokasi → slot dikembalikan secara atomik dan board diperbarui. */
  async cancelAllocation(allocationId: string) {
    const result = await this.db.transaction(async (tx) => {
      const [alloc] = await tx
        .update(allocations)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: 'admin' })
        .where(and(eq(allocations.id, allocationId), eq(allocations.status, 'active')))
        .returning();
      if (!alloc) throw new BadRequestException('Alokasi tidak aktif atau tidak ditemukan.');
      await recordEvent(tx, 'allocation.cancelled', {
        allocation_id: alloc.id,
        project_id: alloc.projectId,
        student_id: alloc.studentId,
        reason: 'admin',
      });
      const p = await returnSlots(tx, alloc.projectId);
      return { alloc, project: p };
    });
    if (isOnBoard(result.project!.status)) {
      this.bus.publish({
        kind: 'updated',
        project: toPublic(result.project!),
        actorStudentId: result.alloc.studentId,
        actorChange: 'released',
      });
    }
    return result;
  }

  // ── Siswa (whitelist) ──────────────────────────────────────────────────
  listStudents() {
    return this.db
      .select({
        id: students.id,
        email: students.email,
        name: students.name,
        cohort: students.cohort,
        eligible: students.eligible,
        maxActiveProjects: students.maxActiveProjects,
        lastLoginAt: students.lastLoginAt,
        // Kolom luar ditulis lengkap: di select satu tabel Drizzle merender ${students.id} sebagai "id" saja,
        // yang di dalam subquery akan terbaca sebagai a.id.
        activeCount: sql<number>`(select count(*)::int from ${allocations} a where a.student_id = "students"."id" and a.status = 'active')`,
      })
      .from(students)
      .orderBy(asc(students.email));
  }

  /**
   * Impor CSV sederhana: `email,nama,cohort,max_active_projects` (header opsional).
   * Upsert berdasarkan lower(email); email yang diimpor ulang otomatis eligible lagi.
   */
  async importStudents(csv: string) {
    let imported = 0;
    const skipped: string[] = [];
    for (const line of (csv ?? '').split(/\r?\n/)) {
      const [emailRaw, name, cohort, maxRaw] = line.split(/[,;\t]/).map((s) => s?.trim());
      if (!emailRaw || /^e-?mail$/i.test(emailRaw)) continue;
      const email = emailRaw.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        skipped.push(emailRaw);
        continue;
      }
      const max = Number.isInteger(Number(maxRaw)) && Number(maxRaw) > 0 ? Number(maxRaw) : 1;
      await this.db.execute(sql`
        INSERT INTO students (email, name, cohort, max_active_projects, eligible)
        VALUES (${email}, ${name || null}, ${cohort || null}, ${max}, true)
        ON CONFLICT (lower(email)) DO UPDATE SET
          name = COALESCE(EXCLUDED.name, students.name),
          cohort = COALESCE(EXCLUDED.cohort, students.cohort),
          max_active_projects = EXCLUDED.max_active_projects,
          eligible = true,
          updated_at = now()`);
      imported++;
    }
    return { imported, skipped };
  }

  async toggleEligible(id: string) {
    const [s] = await this.db
      .update(students)
      .set({ eligible: sql`NOT ${students.eligible}`, updatedAt: new Date() })
      .where(eq(students.id, id))
      .returning();
    if (!s) throw new NotFoundException('Siswa tidak ditemukan');
    return s;
  }
}

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // cegah CSV/formula injection di Excel
  return `"${s.replace(/"/g, '""')}"`;
}
