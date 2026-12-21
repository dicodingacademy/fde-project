import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminGuard, StudentGuard } from '../common/guards';
import { isHtmx } from '../common/session';
import { ViewService } from '../common/view.service';
import { adminNavbar, toProposalPanelVM, toProposalRowVM } from '../views/presenters';
import type { AdminProposalsPageVM } from '../views/view-models';
import { PROPOSAL_FILTERS, proposalWindowHours, ProposalsService, type ProposalFilter, type ProposalForm } from './proposals.service';

const FILTER_LABELS: Record<ProposalFilter, string> = {
  review: 'Menunggu review',
  waiting: 'Belum dikirim',
  revision: 'Perlu revisi',
  approved: 'Disetujui',
  expired: 'Hangus',
  rejected: 'Ditolak',
  all: 'Semua',
};

const flashTo = (res: Response, path: string, flash: string, kind?: 'error') =>
  res.redirect(303, `${path}?flash=${encodeURIComponent(flash)}${kind ? '&flashKind=error' : ''}`);

@Controller()
export class ProposalsController {
  constructor(
    private readonly proposals: ProposalsService,
    private readonly views: ViewService,
  ) {}

  // ── Siswa ──────────────────────────────────────────────────────────────
  /**
   * Kirim / perbarui proposal. HTMX → panel terbaru (outerHTML) + toast; error validasi ditangani
   * HttpExceptionFilter (toast + HX-Reswap none) sehingga isian form tidak hilang.
   */
  @Post('my-projects/:allocationId/proposal')
  @HttpCode(200)
  @UseGuards(StudentGuard)
  async submit(
    @Param('allocationId', ParseUUIDPipe) allocationId: string,
    @Body() body: ProposalForm,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const uid = req.user!.uid;
    if (!isHtmx(req)) {
      try {
        const r = await this.proposals.submit(uid, allocationId, body);
        return flashTo(res, '/my-projects', r.isUpdate ? 'Proposal diperbarui.' : 'Proposal terkirim. Admin akan meninjaunya.');
      } catch (e) {
        return flashTo(res, '/my-projects', (e as Error).message, 'error');
      }
    }
    const { isUpdate } = await this.proposals.submit(uid, allocationId, body);
    const panel = this.views.render('partials/proposal-panel', toProposalPanelVM(await this.proposals.panelSource(uid, allocationId)));
    res.send(panel + this.views.toast('success', isUpdate ? 'Proposal diperbarui.' : 'Proposal terkirim. Admin akan meninjaunya.'));
  }

  // ── Admin ──────────────────────────────────────────────────────────────
  @Get('admin/proposals')
  @UseGuards(AdminGuard)
  async list(@Req() req: Request, @Res() res: Response, @Query('status') statusQ?: string, @Query('flash') flash?: string) {
    const current = (PROPOSAL_FILTERS as readonly string[]).includes(statusQ ?? '') ? (statusQ as ProposalFilter) : 'review';
    const [rows, counts] = await Promise.all([this.proposals.listForAdmin(current), this.proposals.counts()]);
    const vm: AdminProposalsPageVM = {
      navbar: adminNavbar(req.user!, 'proposals'),
      windowHours: proposalWindowHours(),
      filter: {
        current,
        options: PROPOSAL_FILTERS.map((f) => ({ value: f, label: FILTER_LABELS[f], count: counts[f] })),
      },
      rows: rows.map(toProposalRowVM),
    };
    res.render('pages/admin/proposals', { title: 'Review proposal', flash, ...vm });
  }

  @Post('admin/proposals/:allocationId/approve')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async approve(@Param('allocationId', ParseUUIDPipe) id: string, @Body('note') note: string, @Req() req: Request, @Res() res: Response) {
    const row = await this.proposals.review(id, req.user!.email, 'approve', note);
    this.sendRow(req, res, row, `Proposal ${row.studentName || row.studentEmail} untuk ${row.businessName} disetujui.`);
  }

  @Post('admin/proposals/:allocationId/revise')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async revise(@Param('allocationId', ParseUUIDPipe) id: string, @Body('note') note: string, @Req() req: Request, @Res() res: Response) {
    const row = await this.proposals.review(id, req.user!.email, 'revise', note);
    this.sendRow(req, res, row, `Permintaan revisi dikirim ke ${row.studentName || row.studentEmail}.`);
  }

  @Post('admin/proposals/:allocationId/reject')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async reject(@Param('allocationId', ParseUUIDPipe) id: string, @Body('note') note: string, @Req() req: Request, @Res() res: Response) {
    const row = await this.proposals.reject(id, req.user!.email, note);
    this.sendRow(req, res, row, `Proposal ${row.studentName || row.studentEmail} ditolak; slot ${row.businessName} dilepas.`);
  }

  private sendRow(req: Request, res: Response, row: Parameters<typeof toProposalRowVM>[0], message: string) {
    if (!isHtmx(req)) return flashTo(res, '/admin/proposals', message);
    res.send(this.views.render('partials/proposal-row', toProposalRowVM(row)) + this.views.toast('success', message));
  }
}
