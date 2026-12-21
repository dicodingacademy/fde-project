import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { AdminGuard } from '../common/guards';
import { isHtmx } from '../common/session';
import { ViewService } from '../common/view.service';
import { adminNavbar, toRowVM } from '../views/presenters';
import type { AdminProjectsPageVM, AdminStatus } from '../views/view-models';
import { defaultBannerUrl } from '../uploads/default-banner';
import { BANNER_MAX_BYTES, removeBanner, saveBanner } from '../uploads/banner.storage';
import { ADMIN_FILTERS, AdminService, type ProjectForm } from './admin.service';

const back = (res: Response, path: string, flash: string, kind?: 'error') =>
  res.redirect(
    303,
    `${path}${path.includes('?') ? '&' : '?'}flash=${encodeURIComponent(flash)}${kind ? '&flashKind=error' : ''}`,
  );

const STATUS_OPTIONS: AdminProjectsPageVM['filter']['options'] = [
  { value: 'all', label: 'Semua' },
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'open', label: 'Open' },
  { value: 'full', label: 'Full' },
  { value: 'closed', label: 'Closed' },
];

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly views: ViewService,
  ) {}

  @Get()
  index(@Res() res: Response) {
    res.redirect('/admin/projects');
  }

  // ── Kurasi submission ──────────────────────────────────────────────────
  @Get('projects')
  async projects(
    @Req() req: Request,
    @Res() res: Response,
    @Query('status') statusQ?: string,
    @Query('q') q = '',
    @Query('flash') flash?: string,
  ) {
    const status = (ADMIN_FILTERS as readonly string[]).includes(statusQ ?? '') ? (statusQ as AdminStatus) : 'all';
    const rows = (await this.admin.listRows(status, q)).map(toRowVM);
    if (isHtmx(req) && !req.get('HX-History-Restore-Request')) {
      return res.send(this.views.render('partials/submission-rows', { rows }));
    }

    const s = await this.admin.stats();
    const h = this.views.helpers;
    const vm: AdminProjectsPageVM = {
      navbar: adminNavbar(req.user!, 'projects'),
      webhook: {
        active: !!process.env.TALLY_SIGNING_SECRET,
        lastSync: s.lastSubmissionAt ? `submission terakhir ${h.fmtShortDate(s.lastSubmissionAt)}, ${h.fmtTime(s.lastSubmissionAt)} WIB` : 'belum ada submission',
      },
      syncUrl: null,
      stats: [
        { key: 'draft', label: 'Draft', value: s.draft, note: `${s.draftToday} masuk hari ini`, dot: '#a1a1aa' },
        {
          key: 'scheduled',
          label: 'Scheduled',
          value: s.scheduled,
          note: s.nextRelease ? `Rilis terdekat ${h.fmtWeekdayTime(s.nextRelease)}` : 'Belum ada jadwal rilis',
          dot: '#f59e0b',
        },
        { key: 'open', label: 'Open', value: s.open, note: `${s.openSlots} slot masih tersedia`, dot: '#16a34a' },
        { key: 'full', label: 'Full', value: s.full, note: 'Semua slot sudah diklaim', dot: '#71717a' },
      ],
      filter: { q, status, options: STATUS_OPTIONS },
      actionUrl: '/admin/projects',
      total: s.total,
      rows,
    };
    res.render('pages/admin/projects', { title: 'Kurasi submission', flash, ...vm });
  }

  @Get('projects/:id')
  async edit(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('flash') flash?: string,
    @Query('flashKind') flashKind?: string,
  ) {
    const data = await this.admin.getProject(id);
    res.render('pages/admin/project-edit', {
      title: `Kurasi · ${data.project.businessName}`,
      navbar: adminNavbar(req.user!, 'projects'),
      ...data,
      row: toRowVM({ ...data.project, picName: data.contact?.picName ?? null }),
      rawJson: data.rawPayload ? JSON.stringify(data.rawPayload, null, 2) : null,
      bannerDefault: defaultBannerUrl(id),
      flash,
      flashKind: flashKind === 'error' ? 'error' : undefined,
    });
  }

  @Post('projects/:id')
  async save(@Param('id', ParseUUIDPipe) id: string, @Body() body: ProjectForm, @Res() res: Response) {
    await this.admin.updateProject(id, body);
    back(res, `/admin/projects/${id}`, 'Perubahan disimpan.');
  }

  /**
   * Foto banner halaman detail (multipart, field `banner`). Batas keras multer sedikit di atas 5 MB
   * supaya pesan "maksimal 5 MB" yang ramah datang dari saveBanner, bukan galat bawaan multer.
   */
  @Post('projects/:id/banner')
  @UseInterceptors(FileInterceptor('banner', { limits: { fileSize: BANNER_MAX_BYTES + 1024 * 1024, files: 1 } }))
  async uploadBanner(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Res() res: Response,
  ) {
    let url: string | null = null;
    try {
      url = await saveBanner(file);
      await this.admin.setBanner(id, url);
    } catch (e) {
      await removeBanner(url);
      if (e instanceof HttpException && e.getStatus() < 500) return back(res, `/admin/projects/${id}`, e.message, 'error');
      throw e;
    }
    back(res, `/admin/projects/${id}`, 'Foto banner diperbarui.');
  }

  @Post('projects/:id/banner/delete')
  async deleteBanner(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.admin.setBanner(id, null);
    back(res, `/admin/projects/${id}`, 'Foto banner dihapus.');
  }

  /** Dari tabel (HTMX) → baris terbaru + toast. Dari halaman edit (form biasa) → redirect. */
  @Post('projects/:id/publish')
  @HttpCode(200)
  async publish(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const p = await this.admin.publishNow(id);
    if (!isHtmx(req)) return back(res, `/admin/projects/${id}`, 'Proyek tayang di board peserta.');
    await this.sendRow(res, id, `${p.businessName} tayang di board peserta.`);
  }

  /** Ubah kuota inline dari tabel kurasi. */
  @Post('projects/:id/slots')
  @HttpCode(200)
  async slots(@Param('id', ParseUUIDPipe) id: string, @Body('maxSlots') maxSlots: string, @Res() res: Response) {
    const p = await this.admin.setMaxSlots(id, maxSlots);
    await this.sendRow(res, id, `Kuota ${p.businessName} menjadi ${p.maxSlots} slot.`);
  }

  private async sendRow(res: Response, id: string, message: string) {
    const row = toRowVM(await this.admin.getRow(id));
    res.send(this.views.render('partials/submission-row', row) + this.views.toast('success', message));
  }

  @Post('projects/:id/schedule')
  async schedule(@Param('id', ParseUUIDPipe) id: string, @Body('releaseAt') releaseAt: string, @Res() res: Response) {
    await this.admin.schedule(id, releaseAt);
    back(res, `/admin/projects/${id}`, 'Jadwal rilis disimpan. Proyek tampil sebagai "Segera rilis".');
  }

  @Post('projects/:id/close')
  async close(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.admin.close(id);
    back(res, `/admin/projects/${id}`, 'Proyek ditutup.');
  }

  @Post('projects/:id/draft')
  async draft(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.admin.backToDraft(id);
    back(res, `/admin/projects/${id}`, 'Proyek dikembalikan ke draft.');
  }

  // ── Alokasi ────────────────────────────────────────────────────────────
  @Get('allocations')
  async allocations(@Req() req: Request, @Res() res: Response, @Query('flash') flash?: string) {
    res.render('pages/admin/allocations', {
      title: 'Alokasi',
      navbar: adminNavbar(req.user!, 'allocations'),
      rows: await this.admin.listAllocations(),
      flash,
    });
  }

  @Get('allocations.csv')
  async allocationsCsv(@Res() res: Response) {
    const csv = await this.admin.allocationsCsv();
    const stamp = new Date().toISOString().slice(0, 10);
    res
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="alokasi-fde-${stamp}.csv"`)
      .send(csv);
  }

  @Post('allocations/:id/cancel')
  async cancelAllocation(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.admin.cancelAllocation(id);
    back(res, '/admin/allocations', 'Alokasi dibatalkan, slot dikembalikan ke board.');
  }

  // ── Peserta (whitelist) ────────────────────────────────────────────────
  @Get('students')
  async students(@Req() req: Request, @Res() res: Response, @Query('flash') flash?: string) {
    res.render('pages/admin/students', {
      title: 'Peserta',
      navbar: adminNavbar(req.user!, 'students'),
      rows: await this.admin.listStudents(),
      flash,
    });
  }

  @Post('students/import')
  async importStudents(@Body('csv') csv: string, @Res() res: Response) {
    const { imported, skipped } = await this.admin.importStudents(csv);
    const msg = `${imported} email diimpor.` + (skipped.length ? ` Dilewati (format salah): ${skipped.join(', ')}` : '');
    back(res, '/admin/students', msg);
  }

  @Post('students/:id/toggle')
  async toggle(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const s = await this.admin.toggleEligible(id);
    back(res, '/admin/students', `${s.email} → ${s.eligible ? 'eligible' : 'diblokir'}`);
  }
}
