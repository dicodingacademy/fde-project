import { Inject, Injectable, Logger } from '@nestjs/common';
import { downloadBanner, removeBanner, safeRemoteImageUrl } from '../uploads/banner.storage';
import { ConfigService } from '@nestjs/config';
import { DB, type Database } from '../db/db.module';
import { and, eq } from 'drizzle-orm';
import { projectContacts, projects, ProjectStatus, tallySubmissions } from '../db/schema';
import { mapTallySubmission } from './tally.mapper';
import { recordEvent } from '../integrations/events';
import type { TallyWebhookPayload } from './tally.types';

export type IngestResult =
  | { status: 'created'; projectId: string; submissionId: string }
  | { status: 'duplicate'; submissionId: string }
  | { status: 'ignored'; reason: string };

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: ConfigService,
  ) {}

  async ingestTally(payload: TallyWebhookPayload): Promise<IngestResult> {
    if (payload?.eventType !== 'FORM_RESPONSE') {
      return { status: 'ignored', reason: `eventType ${payload?.eventType ?? 'unknown'}` };
    }
    const submissionId = payload.data?.submissionId ?? payload.data?.responseId;
    if (!submissionId) return { status: 'ignored', reason: 'missing submissionId' };

    const mapped = mapTallySubmission(payload);
    const defaultStatus: ProjectStatus =
      this.config.get('TALLY_DEFAULT_STATUS') === 'scheduled' ? 'scheduled' : 'draft';
    const releaseAt =
      defaultStatus === 'scheduled'
        ? new Date(Date.now() + Number(this.config.get('TALLY_DEFAULT_RELEASE_HOURS') ?? 24) * 3600_000)
        : null;

    const remoteBanner = safeRemoteImageUrl(mapped.bannerUrl);
    const result = await this.db.transaction(async (tx) => {
      // Idempotensi: retry Tally dengan submissionId yang sama → tidak ada baris baru.
      // Retry yang datang bersamaan menunggu kunci unique index lalu jatuh ke DO NOTHING.
      const inserted = await tx
        .insert(tallySubmissions)
        .values({
          submissionId,
          eventId: payload.eventId,
          formId: payload.data.formId,
          formName: payload.data.formName,
          rawPayload: payload,
        })
        .onConflictDoNothing({ target: tallySubmissions.submissionId })
        .returning({ id: tallySubmissions.id });

      if (inserted.length === 0) {
        this.logger.log(`Duplikat submission ${submissionId} diabaikan`);
        return { status: 'duplicate', submissionId } as const;
      }

      const businessName = mapped.businessName ?? mapped.picName ?? 'UMKM tanpa nama';
      const [project] = await tx
        .insert(projects)
        .values({
          submissionId,
          title: mapped.title ?? `Proyek Digital ${businessName}`,
          businessName,
          category: mapped.category,
          location: mapped.location,
          summary: mapped.summary,
          profile: mapped.profile, // titik awal; admin merapikan saat kurasi
          problem: mapped.problem,
          problemNote: mapped.problemNote,
          needs: mapped.needs,
          tags: mapped.tags,
          businessFacts: mapped.businessFacts,
          bannerUrl: remoteBanner,
          status: defaultStatus,
          maxSlots: Math.max(1, Number(this.config.get('TALLY_DEFAULT_MAX_SLOTS') ?? 1)),
          releaseAt,
        })
        .returning({ id: projects.id });

      await tx.insert(projectContacts).values({
        projectId: project.id,
        picName: mapped.picName,
        picRole: mapped.picRole,
        whatsapp: mapped.whatsapp,
        email: mapped.email,
        address: mapped.address,
        notes: mapped.notes,
      });

      await recordEvent(tx, 'project.submitted', { project_id: project.id, tally_submission_id: submissionId, status: defaultStatus });
      this.logger.log(`Submission ${submissionId} → proyek ${project.id} (${defaultStatus})`);
      return { status: 'created', projectId: project.id, submissionId } as const;
    });

    // Di luar transaksi & tanpa ditunggu: Tally tidak perlu menunggu unduhan foto.
    if (result.status === 'created' && remoteBanner) void this.localizeBanner(result.projectId, remoteBanner);
    return result;
  }

  /** Salin foto Tally ke server kita; hanya menimpa bila admin belum mengganti bannernya. */
  async localizeBanner(projectId: string, remoteUrl: string) {
    const local = await downloadBanner(remoteUrl);
    if (!local) {
      this.logger.warn(`Foto banner proyek ${projectId} tidak bisa diunduh; tetap memakai URL Tally`);
      return;
    }
    const updated = await this.db
      .update(projects)
      .set({ bannerUrl: local, updatedAt: new Date() })
      .where(and(eq(projects.id, projectId), eq(projects.bannerUrl, remoteUrl)))
      .returning({ id: projects.id });
    if (updated.length === 0) await removeBanner(local);
  }
}
