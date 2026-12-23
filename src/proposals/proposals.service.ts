import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { emailHtml, MailService } from '../common/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { viewHelpers as h } from '../common/view.service';
import { DB, type Database } from '../db/db.module';
import { allocations, projects, proposals, students } from '../db/schema';
import { isOnBoard, ProjectEventsBus } from '../events/project-events.bus';
import { toPublic } from '../projects/projects.service';
import { returnSlots } from '../projects/slots';
import { recordEvent } from '../integrations/events';
import {
  proposalReviewHours,
  proposalWindowHours,
  reminderLeadMinutes,
  revisionWindowHours,
  SUMMARY_MIN,
} from './proposal-window';

export { proposalWindowHours, proposalWindowMs } from './proposal-window';

export interface ProposalForm {
  docUrl?: string;
  summary?: string;
}

/** Kunci filter halaman admin /admin/proposals. */
export const PROPOSAL_FILTERS = ['review', 'waiting', 'revision', 'approved', 'expired', 'rejected', 'all'] as const;
export type ProposalFilter = (typeof PROPOSAL_FILTERS)[number];

const SUMMARY_MAX = 3000;

function parseDocUrl(raw?: string): string {
  const v = (raw ?? '').trim();
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new BadRequestException('Tautan dokumen proposal tidak valid. Gunakan tautan lengkap (https://…).');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new BadRequestException('Tautan dokumen proposal harus diawali http:// atau https://.');
  }
  if (v.length > 2000) throw new BadRequestException('Tautan dokumen terlalu panjang.');
  return u.toString();
}

function parseSummary(raw?: string): string {
  const v = (raw ?? '').trim();
  if (v.length < SUMMARY_MIN) {
    throw new BadRequestException(`Ringkasan proposal minimal ${SUMMARY_MIN} karakter.`);
  }
  if (v.length > SUMMARY_MAX) throw new BadRequestException(`Ringkasan proposal maksimal ${SUMMARY_MAX} karakter.`);
  return v;
}

/** Kolom baris proposal untuk admin (satu baris per alokasi). */
const adminRowColumns = {
  allocationId: allocations.id,
  allocationStatus: allocations.status,
  claimedAt: allocations.claimedAt,
  proposalDueAt: allocations.proposalDueAt,
  cancelReason: allocations.cancelReason,
  cancelledAt: allocations.cancelledAt,
  studentId: students.id,
  studentName: students.name,
  studentEmail: students.email,
  cohort: students.cohort,
  projectId: projects.id,
  projectTitle: projects.title,
  businessName: projects.businessName,
  proposalId: proposals.id,
  proposalStatus: proposals.status,
  docUrl: proposals.docUrl,
  summary: proposals.summary,
  adminNote: proposals.adminNote,
  revisionCount: proposals.revisionCount,
  submittedAt: proposals.submittedAt,
  reviewedAt: proposals.reviewedAt,
  reviewedBy: proposals.reviewedBy,
};

/** Potong catatan admin agar notifikasi tetap ringkas; teks lengkap ada di Proyek saya & email. */
const clip = (t: string, max = 160) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);

@Injectable()
export class ProposalsService {
  private readonly logger = new Logger(ProposalsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly bus: ProjectEventsBus,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── Siswa ──────────────────────────────────────────────────────────────

  /**
   * Kirim / perbarui proposal. Baris alokasi dikunci (FOR UPDATE) sehingga bersaing aman dengan
   * penjadwal pelepasan slot: siapa pun yang lebih dulu mengunci menang, dan penjadwal hanya
   * melepas alokasi dengan `proposal_submitted_at IS NULL`.
   */
  async submit(studentId: string, allocationId: string, form: ProposalForm) {
    const docUrl = parseDocUrl(form.docUrl);
    const summary = parseSummary(form.summary);

    const result = await this.db.transaction(async (tx) => {
      const [a] = await tx
        .select()
        .from(allocations)
        .where(and(eq(allocations.id, allocationId), eq(allocations.studentId, studentId)))
        .for('update');
      if (!a) throw new NotFoundException('Alokasi tidak ditemukan.');
      if (a.status !== 'active') {
        throw new BadRequestException(
          a.cancelReason === 'proposal_expired'
            ? 'Batas waktu kirim proposal sudah lewat dan slot Anda sudah dilepas.'
            : 'Alokasi ini sudah tidak aktif.',
        );
      }
      const now = new Date();
      if (!a.proposalSubmittedAt && a.proposalDueAt && a.proposalDueAt <= now) {
        throw new BadRequestException('Batas waktu kirim proposal sudah lewat. Slot akan segera dilepas.');
      }

      const [existing] = await tx.select().from(proposals).where(eq(proposals.allocationId, a.id)).for('update');
      if (existing?.status === 'approved') {
        throw new BadRequestException('Proposal sudah disetujui sehingga tidak bisa diubah lagi.');
      }

      let proposal;
      if (existing) {
        [proposal] = await tx
          .update(proposals)
          .set({
            docUrl,
            summary,
            status: 'submitted',
            submittedAt: now,
            updatedAt: now,
            revisionCount:
              existing.status === 'revision_requested' ? existing.revisionCount + 1 : existing.revisionCount,
          })
          .where(eq(proposals.id, existing.id))
          .returning();
      } else {
        [proposal] = await tx.insert(proposals).values({ allocationId: a.id, docUrl, summary }).returning();
      }
      if (!a.proposalSubmittedAt) {
        await tx.update(allocations).set({ proposalSubmittedAt: now }).where(eq(allocations.id, a.id));
      }
      await recordEvent(tx, 'proposal.submitted', {
        proposal_id: proposal!.id,
        allocation_id: a.id,
        project_id: a.projectId,
        student_id: a.studentId,
        revision_count: proposal!.revisionCount,
        resubmission: !!existing,
      });
      return { proposal: proposal!, isUpdate: !!existing };
    });
    // Siswa menunggu review untuk bisa menghubungi UMKM → admin perlu tahu secepatnya.
    void this.notifyAdminsSubmitted(allocationId, result.isUpdate).catch((e) =>
      this.logger.warn(`Notifikasi admin gagal: ${e}`),
    );
    return result;
  }

  private async notifyAdminsSubmitted(allocationId: string, isUpdate: boolean) {
    const admins = (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean);
    if (!admins.length) return;
    const row = await this.getAdminRow(allocationId);
    const url = `${this.mail.appUrl}/admin/proposals?status=review`;
    const what = isUpdate ? 'memperbarui proposal' : 'mengirim proposal';
    const paragraphs = [
      `${row.studentName} ${what} untuk ${row.businessName}.`,
      `Kontak PIC UMKM baru terbuka untuk peserta setelah proposal disetujui, jadi usahakan direview dalam ${proposalReviewHours()} jam.`,
    ];
    this.mail.sendQuietly({
      to: admins.join(', '),
      subject: `Proposal ${isUpdate ? 'diperbarui' : 'baru'}: ${row.businessName}`,
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: emailHtml({
        heading: isUpdate ? 'Proposal diperbarui' : 'Proposal baru masuk',
        paragraphs,
        cta: { label: 'Review proposal', url },
      }),
    });
  }

  /** Data panel proposal untuk satu alokasi milik siswa (dirender ulang setelah kirim). */
  async panelSource(studentId: string, allocationId: string) {
    const [row] = await this.db
      .select({
        allocationId: allocations.id,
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
      })
      .from(allocations)
      .leftJoin(proposals, eq(proposals.allocationId, allocations.id))
      .where(and(eq(allocations.id, allocationId), eq(allocations.studentId, studentId)));
    if (!row) throw new NotFoundException('Alokasi tidak ditemukan.');
    return row;
  }

  /** Alokasi yang hangus dalam 7 hari terakhir → pemberitahuan di halaman Proyek saya. */
  recentlyExpired(studentId: string) {
    return this.db
      .select({
        allocationId: allocations.id,
        projectId: projects.id,
        businessName: projects.businessName,
        cancelledAt: allocations.cancelledAt,
        cancelReason: allocations.cancelReason,
        proposalStatus: proposals.status,
        adminNote: proposals.adminNote,
      })
      .from(allocations)
      .innerJoin(projects, eq(projects.id, allocations.projectId))
      .leftJoin(proposals, eq(proposals.allocationId, allocations.id))
      .where(
        and(
          eq(allocations.studentId, studentId),
          inArray(allocations.cancelReason, ['proposal_expired', 'proposal_rejected']),
          gt(allocations.cancelledAt, sql`now() - interval '7 days'`),
        ),
      )
      .orderBy(desc(allocations.cancelledAt));
  }

  /** Email konfirmasi klaim + batas waktu proposal (dikirim setelah klaim sukses). */
  async notifyClaimed(studentId: string, projectId: string) {
    const [row] = await this.db
      .select({
        email: students.email,
        name: students.name,
        businessName: projects.businessName,
        dueAt: allocations.proposalDueAt,
      })
      .from(allocations)
      .innerJoin(students, eq(students.id, allocations.studentId))
      .innerJoin(projects, eq(projects.id, allocations.projectId))
      .where(
        and(
          eq(allocations.studentId, studentId),
          eq(allocations.projectId, projectId),
          eq(allocations.status, 'active'),
        ),
      );
    if (!row?.dueAt) return;
    const due = h.fmtDateTimeLong(row.dueAt);
    const url = `${this.mail.appUrl}/my-projects`;
    const body = [
      `Anda berhasil mengambil proyek ${row.businessName}. Slot ini ditahan untuk Anda selama ${proposalWindowHours()} jam.`,
      'Kirim proposal (tautan dokumen + ringkasan rencana kerja) di halaman Proyek saya sebelum batas waktu di atas. Jika tidak, slot otomatis dilepas dan bisa diambil peserta lain.',
    ];
    this.mail.sendQuietly({
      to: row.email,
      subject: `Kirim proposal ${row.businessName} sebelum ${h.fmtTime(row.dueAt)} WIB`,
      text: `Batas kirim proposal: ${due}\n\n${body.join('\n\n')}\n\n${url}`,
      html: emailHtml({
        heading: 'Slot proyek diamankan',
        highlight: `Batas proposal: ${due}`,
        paragraphs: body,
        cta: { label: 'Kirim proposal', url },
      }),
    });
  }

  // ── Admin ──────────────────────────────────────────────────────────────

  private filterWhere(filter: ProposalFilter): SQL | undefined {
    const active = eq(allocations.status, 'active');
    switch (filter) {
      case 'review':
        return and(active, eq(proposals.status, 'submitted'));
      case 'revision':
        return and(active, eq(proposals.status, 'revision_requested'));
      case 'approved':
        return eq(proposals.status, 'approved');
      case 'waiting':
        return and(active, isNull(proposals.id));
      case 'expired':
        return eq(allocations.cancelReason, 'proposal_expired');
      case 'rejected':
        return eq(allocations.cancelReason, 'proposal_rejected');
      default:
        // Semua yang relevan untuk proses proposal (alokasi yang dibatalkan admin tanpa proposal tidak ikut).
        return or(active, isNotNull(proposals.id), eq(allocations.cancelReason, 'proposal_expired'));
    }
  }

  private rowQuery() {
    return this.db
      .select(adminRowColumns)
      .from(allocations)
      .innerJoin(students, eq(students.id, allocations.studentId))
      .innerJoin(projects, eq(projects.id, allocations.projectId))
      .leftJoin(proposals, eq(proposals.allocationId, allocations.id));
  }

  listForAdmin(filter: ProposalFilter) {
    return this.rowQuery()
      .where(this.filterWhere(filter))
      .orderBy(
        // Yang perlu tindakan admin di atas, lalu yang tenggatnya paling dekat.
        sql`CASE ${proposals.status} WHEN 'submitted' THEN 0 WHEN 'revision_requested' THEN 2 WHEN 'approved' THEN 3 ELSE 1 END`,
        sql`${proposals.submittedAt} ASC NULLS LAST`,
        sql`${allocations.proposalDueAt} ASC NULLS LAST`,
        desc(allocations.claimedAt),
      );
  }

  async getAdminRow(allocationId: string) {
    const [row] = await this.rowQuery().where(eq(allocations.id, allocationId));
    if (!row) throw new NotFoundException('Alokasi tidak ditemukan.');
    return row;
  }

  async counts(): Promise<Record<ProposalFilter, number>> {
    const entries = await Promise.all(
      PROPOSAL_FILTERS.map(async (f) => {
        const [r] = await this.db
          .select({ n: sql<number>`count(*)::int` })
          .from(allocations)
          .leftJoin(proposals, eq(proposals.allocationId, allocations.id))
          .where(this.filterWhere(f));
        return [f, r?.n ?? 0] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<ProposalFilter, number>;
  }

  /** Setujui atau minta revisi. Hanya proposal yang menunggu review (atau perlu revisi → setujui). */
  async review(allocationId: string, adminEmail: string, decision: 'approve' | 'revise', rawNote?: string) {
    const note = (rawNote ?? '').trim().slice(0, 2000) || null;
    if (decision === 'revise' && !note) {
      throw new BadRequestException('Tuliskan catatan revisi agar peserta tahu apa yang perlu diperbaiki.');
    }
    const allowed = decision === 'approve' ? (['submitted', 'revision_requested'] as const) : (['submitted'] as const);
    const now = new Date();
    const p = await this.db.transaction(async (tx) => {
      const [p] = await tx
        .update(proposals)
        .set({
          status: decision === 'approve' ? 'approved' : 'revision_requested',
          adminNote: note,
          reviewedAt: now,
          reviewedBy: adminEmail,
          updatedAt: now,
        })
        .where(
          and(
            eq(proposals.allocationId, allocationId),
            inArray(proposals.status, [...allowed]),
            sql`EXISTS (SELECT 1 FROM ${allocations} a WHERE a.id = ${proposals.allocationId} AND a.status = 'active')`,
          ),
        )
        .returning();
      // Revisi punya tenggat sendiri: alokasi kembali "belum dikirim" dengan batas baru, sehingga
      // penjadwal yang sama melepas slotnya bila kiriman ulang tak datang (tidak ada slot tertahan selamanya).
      if (p) {
        const [a] = await tx
          .select({ projectId: allocations.projectId, studentId: allocations.studentId })
          .from(allocations)
          .where(eq(allocations.id, allocationId));
        await recordEvent(tx, decision === 'approve' ? 'proposal.approved' : 'proposal.revision_requested', {
          proposal_id: p.id,
          allocation_id: allocationId,
          project_id: a!.projectId,
          student_id: a!.studentId,
          note,
          ...(decision === 'revise'
            ? { resubmit_due_at: new Date(now.getTime() + revisionWindowHours() * 3_600_000).toISOString() }
            : {}),
        });
      }
      if (p && decision === 'revise') {
        await tx
          .update(allocations)
          .set({
            proposalSubmittedAt: null,
            proposalDueAt: new Date(now.getTime() + revisionWindowHours() * 3_600_000),
            proposalReminderSentAt: null,
          })
          .where(eq(allocations.id, allocationId));
      }
      return p;
    });
    if (!p) throw new BadRequestException('Proposal ini sudah direview atau alokasinya tidak aktif lagi.');

    const row = await this.getAdminRow(allocationId);
    this.notifyReviewed(row, decision, note);
    return row;
  }

  private notifyReviewed(
    row: Awaited<ReturnType<ProposalsService['getAdminRow']>>,
    decision: 'approve' | 'revise',
    note: string | null,
  ) {
    const url = `${this.mail.appUrl}/my-projects`;
    const approved = decision === 'approve';
    const paragraphs = approved
      ? [
          `Proposal Anda untuk ${row.businessName} disetujui.`,
          'Kontak PIC UMKM dan grup koordinasi sekarang terbuka di halaman Proyek saya. Kirim salam perkenalan dan jadwalkan kickoff dalam 2×24 jam.',
        ]
      : [
          `Admin meminta perbaikan proposal Anda untuk ${row.businessName}. Perbarui dokumen/ringkasan lalu kirim ulang di halaman Proyek saya.`,
          `Batas kirim ulang: ${h.fmtDateTimeLong(row.proposalDueAt)}. Jika lewat, slot otomatis dilepas.`,
        ];
    if (note) paragraphs.push(`Catatan admin:\n${note}`);
    void this.notifications.push(
      row.studentId,
      approved
        ? {
            kind: 'approved',
            title: `Proposal ${row.businessName} disetujui`,
            body: 'Kontak PIC UMKM dan grup koordinasi sudah terbuka. Jadwalkan kickoff dalam 2×24 jam.',
            href: '/my-projects',
          }
        : {
            kind: 'revision',
            title: `Proposal ${row.businessName} perlu revisi`,
            body: `Kirim ulang sebelum ${h.fmtDateTimeLong(row.proposalDueAt)}.${note ? ` Catatan: ${clip(note)}` : ''}`,
            href: '/my-projects',
          },
    );
    this.mail.sendQuietly({
      to: row.studentEmail,
      subject: approved ? `Proposal ${row.businessName} disetujui` : `Proposal ${row.businessName} perlu revisi`,
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: emailHtml({
        heading: approved ? 'Proposal disetujui' : 'Proposal perlu revisi',
        paragraphs,
        cta: { label: 'Buka Proyek saya', url },
      }),
    });
  }

  /**
   * Tolak proposal: alokasi dibatalkan dan slot kembali ke board. Alasan wajib (dikirim ke peserta).
   * Alokasi dikunci FOR UPDATE agar tidak bentrok dengan penjadwal atau review lain.
   */
  async reject(allocationId: string, adminEmail: string, rawNote?: string) {
    const note = (rawNote ?? '').trim().slice(0, 2000);
    if (!note) throw new BadRequestException('Tuliskan alasan penolakan agar peserta tahu kenapa proposalnya ditolak.');
    const now = new Date();
    const touched = await this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(allocations).where(eq(allocations.id, allocationId)).for('update');
      const [p] = a ? await tx.select().from(proposals).where(eq(proposals.allocationId, a.id)).for('update') : [];
      if (!a || a.status !== 'active' || !p || !['submitted', 'revision_requested'].includes(p.status)) {
        throw new BadRequestException('Proposal ini sudah direview atau alokasinya tidak aktif lagi.');
      }
      await tx
        .update(proposals)
        .set({
          status: 'rejected',
          adminNote: note,
          reviewedAt: now,
          reviewedBy: adminEmail,
          updatedAt: now,
        })
        .where(eq(proposals.id, p.id));
      await tx
        .update(allocations)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: 'proposal_rejected',
        })
        .where(eq(allocations.id, a.id));
      const ids = { allocation_id: a.id, project_id: a.projectId, student_id: a.studentId };
      await recordEvent(tx, 'proposal.rejected', { proposal_id: p.id, ...ids, note });
      await recordEvent(tx, 'allocation.cancelled', { ...ids, reason: 'proposal_rejected' });
      return returnSlots(tx, a.projectId, 1);
    });
    if (isOnBoard(touched.status)) this.bus.publish({ kind: 'updated', project: toPublic(touched) });

    const row = await this.getAdminRow(allocationId);
    const url = `${this.mail.appUrl}/projects`;
    const paragraphs = [
      `Proposal Anda untuk ${row.businessName} tidak disetujui, sehingga slot Anda dilepas dan kuota Anda kembali.`,
      `Alasan dari admin:\n${note}`,
      'Anda bisa mengambil proyek lain yang masih tersedia.',
    ];
    void this.notifications.push(row.studentId, {
      kind: 'rejected',
      title: `Proposal ${row.businessName} tidak disetujui`,
      body: `Slot dilepas dan kuota Anda kembali. Alasan: ${clip(note)}`,
      href: '/my-projects',
    });
    this.mail.sendQuietly({
      to: row.studentEmail,
      subject: `Proposal ${row.businessName} tidak disetujui`,
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: emailHtml({
        heading: 'Proposal tidak disetujui',
        paragraphs,
        cta: { label: 'Lihat daftar proyek', url },
      }),
    });
    return row;
  }

  // ── Penjadwal ──────────────────────────────────────────────────────────

  /**
   * Pengingat sekali per tenggat, `reminderLeadMinutes()` sebelum batas kirim/kirim ulang.
   * Ditandai lewat UPDATE bersyarat (… AND reminder_sent_at IS NULL) → tidak terkirim dobel
   * walau aplikasi berjalan di beberapa instance. Revisi baru mereset tanda ini.
   */
  async sendReminders(): Promise<number> {
    const now = new Date();
    const lead = new Date(now.getTime() + reminderLeadMinutes() * 60_000);
    const due = await this.db
      .update(allocations)
      .set({ proposalReminderSentAt: now })
      .where(
        and(
          eq(allocations.status, 'active'),
          isNull(allocations.proposalSubmittedAt),
          isNull(allocations.proposalReminderSentAt),
          gt(allocations.proposalDueAt, now),
          lte(allocations.proposalDueAt, lead),
        ),
      )
      .returning({ id: allocations.id });
    for (const a of due) void this.notifyReminder(a.id);
    return due.length;
  }

  private async notifyReminder(allocationId: string) {
    const row = await this.getAdminRow(allocationId).catch(() => null);
    if (!row?.proposalDueAt) return;
    const revision = row.proposalStatus === 'revision_requested';
    const left = h.fmtCountdown(row.proposalDueAt);
    const url = `${this.mail.appUrl}/my-projects`;
    const paragraphs = [
      revision
        ? `Revisi proposal untuk ${row.businessName} belum dikirim ulang. Sisa waktu ${left}, sampai ${h.fmtDateTimeLong(row.proposalDueAt)}.`
        : `Proposal untuk ${row.businessName} belum dikirim. Sisa waktu ${left}, sampai ${h.fmtDateTimeLong(row.proposalDueAt)}.`,
      'Jika lewat dari batas itu, slot Anda otomatis dilepas dan bisa diambil peserta lain.',
    ];
    void this.notifications.push(row.studentId, {
      kind: 'reminder',
      title: `Sisa ${left}: ${revision ? 'kirim ulang revisi' : 'kirim proposal'} ${row.businessName}`,
      body: `Batas ${h.fmtDateTimeLong(row.proposalDueAt)}. Lewat dari itu, slot otomatis dilepas.`,
      href: '/my-projects',
    });
    this.mail.sendQuietly({
      to: row.studentEmail,
      subject: `Sisa ${left}: ${revision ? 'kirim ulang revisi' : 'kirim proposal'} ${row.businessName}`,
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: emailHtml({
        heading: revision ? 'Revisi belum dikirim' : 'Proposal belum dikirim',
        highlight: `Batas: ${h.fmtDateTimeLong(row.proposalDueAt)}`,
        paragraphs,
        cta: {
          label: revision ? 'Kirim ulang proposal' : 'Kirim proposal',
          url,
        },
      }),
    });
  }

  /**
   * Lepas slot yang batas proposalnya lewat. UPDATE bersyarat → aman dijalankan di banyak instance
   * (baris yang sudah dibatalkan instance lain tidak lagi cocok dengan WHERE).
   */
  async expireOverdue(): Promise<number> {
    const now = new Date();
    const { expired, touched } = await this.db.transaction(async (tx) => {
      const expired = await tx
        .update(allocations)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: 'proposal_expired',
        })
        .where(
          and(
            eq(allocations.status, 'active'),
            isNull(allocations.proposalSubmittedAt),
            lte(allocations.proposalDueAt, now),
          ),
        )
        .returning();
      for (const a of expired) {
        await recordEvent(tx, 'allocation.cancelled', {
          allocation_id: a.id,
          project_id: a.projectId,
          student_id: a.studentId,
          reason: 'proposal_expired',
        });
      }
      const perProject = new Map<string, number>();
      for (const a of expired) perProject.set(a.projectId, (perProject.get(a.projectId) ?? 0) + 1);
      const touched = [];
      for (const [projectId, n] of perProject) touched.push(await returnSlots(tx, projectId, n));
      return { expired, touched };
    });
    if (!expired.length) return 0;

    for (const p of touched) {
      if (isOnBoard(p.status)) this.bus.publish({ kind: 'updated', project: toPublic(p) });
    }
    for (const a of expired) {
      this.logger.log(`Slot hangus (proposal tidak dikirim): alokasi ${a.id}`);
      void this.notifyExpired(a.id);
    }
    return expired.length;
  }

  private async notifyExpired(allocationId: string) {
    const row = await this.getAdminRow(allocationId).catch(() => null);
    if (!row) return;
    const url = `${this.mail.appUrl}/projects`;
    const paragraphs = [
      row.proposalStatus === 'revision_requested'
        ? `Batas waktu kirim ulang revisi proposal untuk ${row.businessName} sudah lewat, sehingga slot Anda dilepas dan kembali tersedia di board.`
        : `Batas waktu kirim proposal untuk ${row.businessName} sudah lewat, sehingga slot Anda dilepas dan kembali tersedia di board.`,
      'Anda bisa mengambil proyek lain yang masih tersedia. Jangan lupa mengirim proposal sebelum batas waktunya.',
    ];
    void this.notifications.push(row.studentId, {
      kind: 'expired',
      title: `Slot ${row.businessName} dilepas`,
      body:
        row.proposalStatus === 'revision_requested'
          ? 'Batas waktu kirim ulang revisi lewat. Anda bisa mengambil proyek lain.'
          : 'Batas waktu kirim proposal lewat. Anda bisa mengambil proyek lain.',
      href: '/projects',
    });
    this.mail.sendQuietly({
      to: row.studentEmail,
      subject: `Slot ${row.businessName} dilepas`,
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: emailHtml({
        heading: 'Slot proyek dilepas',
        paragraphs,
        cta: { label: 'Lihat daftar proyek', url },
      }),
    });
  }
}
