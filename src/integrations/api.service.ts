import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, isNull, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module';
import { allocations, projectContacts, projects, proposals, students } from '../db/schema';
import { iso } from './events';

const PROJECT_STATUSES = ['draft', 'scheduled', 'open', 'full', 'closed'] as const;
const ALLOCATION_STATUSES = ['active', 'cancelled', 'completed'] as const;
const PROPOSAL_STATUSES = ['none', 'submitted', 'revision_requested', 'approved', 'rejected'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ListQuery {
  limit?: string;
  cursor?: string;
  status?: string;
  updated_since?: string;
  project_id?: string;
  student_id?: string;
  proposal_status?: string;
  email?: string;
  eligible?: string;
  include?: string;
}

export interface StudentUpsert {
  email?: unknown;
  name?: unknown;
  cohort?: unknown;
  eligible?: unknown;
  max_active_projects?: unknown;
}

// ── Validasi parameter ───────────────────────────────────────────────────
function oneOf<T extends string>(name: string, v: string | undefined, allowed: readonly T[]): T | undefined {
  if (v === undefined || v === '') return undefined;
  if (!(allowed as readonly string[]).includes(v)) {
    throw new BadRequestException(`Parameter ${name} harus salah satu dari: ${allowed.join(', ')}.`);
  }
  return v as T;
}
function uuidParam(name: string, v: string | undefined) {
  if (v === undefined || v === '') return undefined;
  if (!UUID.test(v)) throw new BadRequestException(`Parameter ${name} harus UUID.`);
  return v;
}
function limitParam(v: string | undefined) {
  if (v === undefined || v === '') return 25;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new BadRequestException('Parameter limit harus bilangan bulat 1–100.');
  return n;
}
function dateParam(name: string, v: string | undefined) {
  if (v === undefined || v === '') return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`Parameter ${name} harus tanggal ISO 8601.`);
  return d;
}

/** Halaman berikutnya: cursor = ID baris terakhir; urutan (kolom waktu, id) menurun. */
function page<T extends { id: string }>(rows: T[], limit: number) {
  const more = rows.length > limit;
  const data = more ? rows.slice(0, limit) : rows;
  return { data, next_cursor: more ? data[data.length - 1]!.id : null };
}

@Injectable()
export class IntegrationsApiService {
  private readonly appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');

  constructor(@Inject(DB) private readonly db: Database) {}

  // ── Proyek ─────────────────────────────────────────────────────────────
  async listProjects(q: ListQuery, canReadContacts: boolean) {
    const limit = limitParam(q.limit);
    const status = oneOf('status', q.status, PROJECT_STATUSES);
    const since = dateParam('updated_since', q.updated_since);
    const cursor = uuidParam('cursor', q.cursor);
    const withContact = this.wantContact(q.include, canReadContacts);
    const where: SQL[] = [];
    if (status) where.push(eq(projects.status, status));
    if (since) where.push(gte(projects.updatedAt, since));
    if (cursor) where.push(sql`(${projects.createdAt}, ${projects.id}) < (SELECT created_at, id FROM projects WHERE id = ${cursor})`);
    const rows = await this.db
      .select({ p: projects, c: projectContacts })
      .from(projects)
      .leftJoin(projectContacts, eq(projectContacts.projectId, projects.id))
      .where(and(...where))
      .orderBy(desc(projects.createdAt), desc(projects.id))
      .limit(limit + 1);
    return page(
      rows.map((r) => this.project(r.p, withContact ? r.c : undefined)),
      limit,
    );
  }

  async getProject(id: string, include: string | undefined, canReadContacts: boolean) {
    const withContact = this.wantContact(include, canReadContacts);
    const [r] = await this.db
      .select({ p: projects, c: projectContacts })
      .from(projects)
      .leftJoin(projectContacts, eq(projectContacts.projectId, projects.id))
      .where(eq(projects.id, id));
    if (!r) throw new NotFoundException('Proyek tidak ditemukan.');
    return { data: this.project(r.p, withContact ? r.c : undefined) };
  }

  private wantContact(include: string | undefined, canRead: boolean) {
    const want = (include ?? '').split(',').map((s) => s.trim()).includes('contact');
    if (want && !canRead) throw new ForbiddenException('include=contact membutuhkan API key dengan scope "contacts:read".');
    return want;
  }

  private project(p: typeof projects.$inferSelect, c?: typeof projectContacts.$inferSelect | null) {
    const banner = p.bannerUrl ? (p.bannerUrl.startsWith('/') ? this.appUrl + p.bannerUrl : p.bannerUrl) : null;
    return {
      id: p.id,
      title: p.title,
      business_name: p.businessName,
      category: p.category,
      location: p.location,
      summary: p.summary,
      tags: p.tags,
      status: p.status,
      slots: { max: p.maxSlots, taken: p.takenSlots, available: Math.max(0, p.maxSlots - p.takenSlots) },
      brief: {
        profile: p.profile,
        problem: p.problem,
        problem_note: p.problemNote,
        needs: p.needs,
        outputs: p.outputs,
        business_facts: p.businessFacts,
        deadline: p.deadline,
        duration: p.duration,
        work_format: p.workFormat,
      },
      banner_url: banner,
      url: `${this.appUrl}/projects/${p.id}`,
      tally_submission_id: p.submissionId,
      release_at: iso(p.releaseAt),
      published_at: iso(p.publishedAt),
      created_at: iso(p.createdAt),
      updated_at: iso(p.updatedAt),
      ...(c !== undefined
        ? {
            contact: c
              ? {
                  pic_name: c.picName,
                  pic_role: c.picRole,
                  whatsapp: c.whatsapp,
                  email: c.email,
                  address: c.address,
                  maps_url: c.mapsUrl,
                  group_name: c.groupName,
                  group_url: c.groupUrl,
                }
              : null,
          }
        : {}),
    };
  }

  // ── Alokasi (+ proposal) ───────────────────────────────────────────────
  private allocationQuery() {
    return this.db
      .select({ a: allocations, s: students, pr: proposals, p: { title: projects.title, businessName: projects.businessName } })
      .from(allocations)
      .innerJoin(students, eq(students.id, allocations.studentId))
      .innerJoin(projects, eq(projects.id, allocations.projectId))
      .leftJoin(proposals, eq(proposals.allocationId, allocations.id));
  }

  async listAllocations(q: ListQuery) {
    const limit = limitParam(q.limit);
    const status = oneOf('status', q.status, ALLOCATION_STATUSES);
    const proposalStatus = oneOf('proposal_status', q.proposal_status, PROPOSAL_STATUSES);
    const projectId = uuidParam('project_id', q.project_id);
    const studentId = uuidParam('student_id', q.student_id);
    const cursor = uuidParam('cursor', q.cursor);
    const where: SQL[] = [];
    if (status) where.push(eq(allocations.status, status));
    if (projectId) where.push(eq(allocations.projectId, projectId));
    if (studentId) where.push(eq(allocations.studentId, studentId));
    if (proposalStatus === 'none') where.push(isNull(proposals.id));
    else if (proposalStatus) where.push(eq(proposals.status, proposalStatus));
    if (cursor) {
      where.push(sql`(${allocations.claimedAt}, ${allocations.id}) < (SELECT claimed_at, id FROM allocations WHERE id = ${cursor})`);
    }
    const rows = await this.allocationQuery()
      .where(and(...where))
      .orderBy(desc(allocations.claimedAt), desc(allocations.id))
      .limit(limit + 1);
    return page(rows.map((r) => this.allocation(r)), limit);
  }

  async getAllocation(id: string) {
    const [r] = await this.allocationQuery().where(eq(allocations.id, id));
    if (!r) throw new NotFoundException('Alokasi tidak ditemukan.');
    return { data: this.allocation(r) };
  }

  private allocation(r: {
    a: typeof allocations.$inferSelect;
    s: typeof students.$inferSelect;
    pr: typeof proposals.$inferSelect | null;
    p: { title: string; businessName: string };
  }) {
    const { a, s, pr } = r;
    return {
      id: a.id,
      status: a.status,
      project: { id: a.projectId, title: r.p.title, business_name: r.p.businessName },
      student: { id: s.id, email: s.email, name: s.name, cohort: s.cohort },
      claimed_at: iso(a.claimedAt),
      proposal_due_at: iso(a.proposalDueAt),
      proposal_submitted_at: iso(a.proposalSubmittedAt),
      cancelled_at: iso(a.cancelledAt),
      cancel_reason: a.cancelReason,
      proposal: pr
        ? {
            id: pr.id,
            status: pr.status,
            doc_url: pr.docUrl,
            summary: pr.summary,
            admin_note: pr.adminNote,
            revision_count: pr.revisionCount,
            submitted_at: iso(pr.submittedAt),
            reviewed_at: iso(pr.reviewedAt),
          }
        : null,
    };
  }

  // ── Peserta ────────────────────────────────────────────────────────────
  private studentSelect() {
    return {
      s: students,
      active: sql<number>`(SELECT count(*)::int FROM ${allocations} a WHERE a.student_id = "students"."id" AND a.status = 'active')`,
    };
  }

  async listStudents(q: ListQuery) {
    const limit = limitParam(q.limit);
    const cursor = uuidParam('cursor', q.cursor);
    const eligible = oneOf('eligible', q.eligible, ['true', 'false'] as const);
    const where: SQL[] = [];
    if (q.email) where.push(eq(sql`lower(${students.email})`, q.email.trim().toLowerCase()));
    if (eligible) where.push(eq(students.eligible, eligible === 'true'));
    if (cursor) where.push(sql`(${students.createdAt}, ${students.id}) < (SELECT created_at, id FROM students WHERE id = ${cursor})`);
    const rows = await this.db
      .select(this.studentSelect())
      .from(students)
      .where(and(...where))
      .orderBy(desc(students.createdAt), desc(students.id))
      .limit(limit + 1);
    return page(rows.map((r) => this.student(r.s, r.active)), limit);
  }

  private student(s: typeof students.$inferSelect, active: number) {
    return {
      id: s.id,
      email: s.email,
      name: s.name,
      cohort: s.cohort,
      eligible: s.eligible,
      max_active_projects: s.maxActiveProjects,
      active_allocations: active,
      last_login_at: iso(s.lastLoginAt),
      created_at: iso(s.createdAt),
      updated_at: iso(s.updatedAt),
    };
  }

  /**
   * Upsert whitelist berdasarkan email (tanpa membedakan huruf besar). Field yang tidak dikirim
   * tidak diubah; peserta baru default eligible = true, max_active_projects = 1.
   */
  async upsertStudents(body: { students?: unknown }) {
    const list = body?.students;
    if (!Array.isArray(list) || list.length === 0) throw new BadRequestException('Body harus berisi "students": [ … ] (1–500 item).');
    if (list.length > 500) throw new BadRequestException('Maksimal 500 peserta per request.');

    let created = 0;
    let updated = 0;
    const errors: { index: number; email: unknown; message: string }[] = [];
    for (const [index, raw] of (list as StudentUpsert[]).entries()) {
      const fail = (message: string) => errors.push({ index, email: raw?.email ?? null, message });
      const email = typeof raw?.email === 'string' ? raw.email.trim().toLowerCase() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail('email tidak valid.'); continue; }
      const str = (v: unknown, n: string) => (v === undefined || v === null ? null : typeof v === 'string' ? v.trim().slice(0, 200) || null : (fail(`${n} harus string.`), undefined));
      const name = str(raw.name, 'name');
      const cohort = str(raw.cohort, 'cohort');
      if (name === undefined || cohort === undefined) continue;
      if (raw.eligible !== undefined && typeof raw.eligible !== 'boolean') { fail('eligible harus boolean.'); continue; }
      const max = raw.max_active_projects;
      if (max !== undefined && !(Number.isInteger(max) && (max as number) >= 0 && (max as number) <= 10)) {
        fail('max_active_projects harus bilangan bulat 0–10.');
        continue;
      }
      const eligible = raw.eligible === undefined ? null : raw.eligible;
      const maxActive = max === undefined ? null : (max as number);
      const res = await this.db.execute<{ inserted: boolean }>(sql`
        INSERT INTO students (email, name, cohort, eligible, max_active_projects)
        VALUES (${email}, ${name}, ${cohort}, COALESCE(${eligible}::boolean, true), COALESCE(${maxActive}::int, 1))
        ON CONFLICT (lower(email)) DO UPDATE SET
          name = COALESCE(${name}, students.name),
          cohort = COALESCE(${cohort}, students.cohort),
          eligible = COALESCE(${eligible}::boolean, students.eligible),
          max_active_projects = COALESCE(${maxActive}::int, students.max_active_projects),
          updated_at = now()
        RETURNING (xmax = 0) AS inserted`);
      if (res.rows[0]?.inserted) created++;
      else updated++;
    }
    return { data: { created, updated, failed: errors.length, errors } };
  }
}
